"""Second translation benchmark: several models, history lengths, with and without a KV cache.
PLaMo runs on mlx-lm, Hy-MT3 (official GGUF) on llama.cpp's llama-server.

round2.py --real TRANSCRIPT.jsonl [--budget SECONDS] [--models ...] [--conditions ...] [--concurrent]
Finished (model, condition, cache) combinations are kept and skipped on the next call.
"""

import argparse
import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import mlx.core as mx
from huggingface_hub import snapshot_download
from mlx_lm import load, stream_generate
from mlx_lm.models.cache import can_trim_prompt_cache, make_prompt_cache, trim_prompt_cache
from mlx_lm.sample_utils import make_sampler

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from run_mt import AsrLoad, memory_state  # noqa: E402
from system import peak_footprint_bytes  # noqa: E402

DATA = HERE.parent / "data"
OUT = DATA / "translate" / "round2"
GGUF = DATA / "mt-models" / "gguf"

MODELS = {
    "plamo-2b-q4": {"family": "plamo", "repo": "pfnet/plamo-3-translate-2b-MLX-4bit",
                    "revision": "b37bcfc26711a619f4e58abafc77262a8425483c"},
    "plamo-0.8b-q4": {"family": "plamo", "repo": "pfnet/plamo-3-translate-0.8b-MLX-4bit",
                      "revision": "1e4243070fec9e40810240f894b60a86c792fc10"},
    "hy-1.8b-q4": {"family": "hy", "gguf": "Hy-MT3-1.8B-Q4_K_M.gguf"},
    "hy-1.8b-q8": {"family": "hy", "gguf": "Hy-MT3-1.8B-Q8_0.gguf"},
    "hy-7b-q4": {"family": "hy", "gguf": "Hy-MT3-7B-Q4_K_M.gguf"},
}
# history pairs; "h8c" drops history in blocks of 8 (keeps 8..15) so the prompt prefix survives
CONDITIONS = {"h0": 0, "bg": 0, "gloss": 0, "h2": 2, "h8": 8, "h8c": 8}
HY_TARGET = {"zh-hans": "中文", "ja": "日语"}
# below this the 20-token repetition-penalty window would differ between cached and uncached runs
MIN_UNCACHED_TOKENS = 32


def window(history, condition):
    pairs = CONDITIONS[condition]
    if not pairs:
        return []
    if condition == "h8c":
        return history[max(0, (len(history) // pairs - 1) * pairs):]
    return history[-pairs:]


class Prompts:
    def prompt(self, condition, text, source, target, history, scene, glossary):
        """history: (source, translation) pairs in the direction being translated, or for Hy the
        previous conversation lines as (line, None)."""
        if self.family == "plamo":
            messages = []
            for src, tgt in history:
                messages += [{"role": "user", "content": src}, {"role": "assistant", "content": tgt}]
            messages.append({"role": "user", "content": text})
            options = {"source_lang": source, "target_lang": target}
            if target == "ja":
                options["form"] = "polite"
            if condition != "h0" and scene:
                options["context"] = scene
            if condition != "h0" and glossary:
                options["glossary"] = [{"source": s, "target": t} for s, t in glossary]
        else:
            language = HY_TARGET[target]
            instruction = f"将以下文本翻译为{language}，注意只需要输出翻译后的结果，不要额外解释：\n\n{text}"
            background = [] if condition in ("h0", "gloss") else ([scene] if scene else []) + [h[0] for h in history]
            if condition == "gloss" and glossary:
                terms = "".join(f"{s} 翻译成 {t}\n" for s, t in glossary)
                content = f"参考下面的翻译：\n{terms}{instruction}"
            elif background:
                joined = "\n".join(background)
                content = f"【背景信息】\n{joined}\n\n请结合背景信息将以下文本翻译为{language}。\n\n【待翻译文本】\n{text}"
            else:
                content = instruction
            messages, options = [{"role": "user", "content": content}], {}
        return self.render(messages, options)


class Plamo(Prompts):
    family = "plamo"

    def __init__(self, name):
        spec = MODELS[name]
        mx.set_cache_limit(256 << 20)
        path = snapshot_download(spec["repo"], revision=spec["revision"], local_files_only=True,
                                 ignore_patterns=["figures/*"])
        start = time.perf_counter()
        self.model, self.tokenizer = load(
            path, trust_remote_code=True, tokenizer_config={"trust_remote_code": True}
        )
        mx.eval(self.model.parameters())
        self.load_s = time.perf_counter() - start
        for token in ("<|plamo:tag|>", "<|plamo:bos|>"):
            self.tokenizer.add_eos_token(token)
        self.examples = {}
        self.reset()

    def reset(self):
        self.cache, self.held = make_prompt_cache(self.model), []
        mx.reset_peak_memory()

    def peaks(self):
        footprint = peak_footprint_bytes()
        return mx.get_peak_memory() / 1e9, footprint / 1e9 if footprint else None

    def close(self):
        self.model = self.cache = None
        mx.clear_cache()

    def render(self, messages, options):
        return self.tokenizer.apply_chat_template(messages, add_generation_prompt=True, tokenize=False, **options)

    def reuse(self, ids):
        common = 0
        for a, b in zip(self.held, ids):
            if a != b:
                break
            common += 1
        common = min(common, max(0, len(ids) - MIN_UNCACHED_TOKENS))
        rebuilt = False
        if common and can_trim_prompt_cache(self.cache):
            trim_prompt_cache(self.cache, self.cache[0].offset - common)
        else:
            rebuilt = bool(common)
            common = 0
            self.cache = make_prompt_cache(self.model)
        return common, rebuilt

    def translate(self, cached, *request):
        start = time.perf_counter()
        prompt = self.prompt(*request)
        ids = self.tokenizer.encode(prompt, add_special_tokens=False)
        reused, rebuilt = self.reuse(ids) if cached else (0, False)
        options = {"max_tokens": 512, "sampler": make_sampler(temp=0)}
        if cached:
            options["prompt_cache"] = self.cache
        output, ttft, last, generated = "", None, None, []
        for response in stream_generate(self.model, self.tokenizer, prompt=mx.array(ids[reused:]), **options):
            if ttft is None:
                ttft = time.perf_counter() - start
            output += response.text
            generated.append(response.token)
            last = response
        total = time.perf_counter() - start
        if cached:
            self.held = (ids + generated)[: self.cache[0].offset]
        self.examples.setdefault(f"{request[0]} {request[2]}->{request[3]} history={bool(request[4])}", prompt)
        return {"text": output.strip(), "total_s": total, "ttft_s": ttft, "prompt_tokens": len(ids),
                "reused_tokens": reused, "rebuilt": rebuilt, "output_tokens": last.generation_tokens,
                "finish": last.finish_reason}


class Hy(Prompts):
    family = "hy"

    def __init__(self, name):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        self.url = f"http://127.0.0.1:{port}"
        OUT.mkdir(parents=True, exist_ok=True)
        start = time.perf_counter()
        with open(OUT / f"llama-server.{name}.log", "w") as log:
            self.server = subprocess.Popen(
                ["llama-server", "-m", str(GGUF / MODELS[name]["gguf"]), "--host", "127.0.0.1", "--port", str(port),
                 "-ngl", "99", "-c", "8192", "-np", "1", "--jinja", "--cache-ram", "0", "--load-mode", "none"],
                stdout=log, stderr=subprocess.STDOUT,
            )
        while True:
            try:
                urllib.request.urlopen(self.url + "/health").read()
                break
            except OSError:
                if self.server.poll() is not None:
                    raise RuntimeError("llama-server exited, see its log")
                time.sleep(0.05)
        self.load_s = time.perf_counter() - start
        self.examples = {}

    def post(self, path, body):
        data = json.dumps(body).encode()
        return urllib.request.urlopen(urllib.request.Request(self.url + path, data, {"Content-Type": "application/json"}))

    def reset(self):
        self.post("/completion", {"prompt": "a", "n_predict": 1, "cache_prompt": False}).read()

    def peaks(self):
        footprint = peak_footprint_bytes(self.server.pid)
        return None, footprint / 1e9 if footprint else None

    def close(self):
        self.server.terminate()
        self.server.wait()

    def render(self, messages, options):
        return json.load(self.post("/apply-template", {"messages": messages}))["prompt"]

    def translate(self, cached, *request):
        start = time.perf_counter()
        prompt = self.prompt(*request)
        ids = json.load(self.post("/tokenize", {"content": prompt, "add_special": False, "parse_special": True}))["tokens"]
        body = {"prompt": ids, "n_predict": 512, "temperature": 0, "top_k": 1, "repeat_penalty": 1.05,
                "repeat_last_n": 64, "cache_prompt": cached, "stream": True}
        output, ttft, last = "", None, None
        with self.post("/completion", body) as response:
            for line in response:
                if not line.startswith(b"data: "):
                    continue
                last = json.loads(line[6:])
                if ttft is None:
                    ttft = time.perf_counter() - start
                output += last["content"]
        total = time.perf_counter() - start
        self.examples.setdefault(f"{request[0]} {request[2]}->{request[3]} history={bool(request[4])}", prompt)
        timings = last["timings"]
        return {"text": output.strip(), "total_s": total, "ttft_s": ttft, "prompt_tokens": len(ids),
                "reused_tokens": timings.get("cache_n", 0), "rebuilt": False,
                "output_tokens": timings["predicted_n"],
                "finish": "stop" if last.get("stop_type") in ("eos", "word") else last.get("stop_type")}


def load_groups(real):
    inputs = json.loads((HERE / "inputs.json").read_text())
    spec = inputs["podcast"]
    podcast = []
    for name, first, end in spec["ranges"]:
        result = json.loads((DATA / "results" / name / "qwen3-asr-1.7b-8bit.json").read_text())
        podcast.append([(f"{name}#{s['index']}", "", s["text"]) for s in result["segments"][first:end]])
    groups = [{"set": "A", "name": "podcast", "spec": spec, "turns": turns} for turns in podcast]
    for d in inputs["dialogues"]:
        turns = [(f"{d['id']}#{n}", who, text) for n, (who, text) in enumerate(d["turns"], 1)]
        groups.append({"set": "B", "name": d["id"], "spec": d, "turns": turns})
    lines = [json.loads(line) for line in Path(real).read_text().splitlines() if line.strip()]
    groups.append({"set": "R", "name": "real", "spec": {"context": "", "glossary": []},
                   "turns": [(d["id"], "", d["text"]) for d in lines],
                   "reference": {d["id"]: d.get("zh", "") for d in lines}})
    return groups, inputs


def run_suite(translator, condition, cached, groups, inputs, teacher):
    """teacher: uncached outputs by id, so a cached run sends exactly the same prompts."""
    rows, done = [], {}

    def one(group_set, row_id, who, text, source, target, history, scene, glossary):
        result = translator.translate(cached, condition, text, source, target, history, scene, glossary)
        rows.append({"set": group_set, "id": row_id, "who": who, "source": text,
                     "history": len(history), "result": result})
        return teacher.get(row_id, result["text"])

    for group in groups:
        if group["set"] == "R" and condition in ("bg", "gloss"):
            continue
        history = []
        for row_id, who, text in group["turns"]:
            previous = history if translator.family == "plamo" else [(src, None) for src, _ in history]
            zh = one(group["set"], row_id, who, text, "ja", "zh-hans", window(previous, condition),
                     group["spec"]["context"], group["spec"]["glossary"])
            history.append((text, zh))
        done[group["name"]] = history

    specs = {g["name"]: g["spec"] for g in groups}
    for n, item in enumerate(inputs["chinese"], 1):
        spec = specs[item["dialogue"]]
        earlier = done[item["dialogue"]][: item["after"]]
        if translator.family == "plamo":
            previous = [(zh, ja) for ja, zh in earlier]
        else:
            previous = [(ja, None) for ja, _ in earlier]
        one("C", f"zh#{n}", "user", item["text"], "zh-hans", "ja", window(previous, condition),
            spec["context"], [(zh, ja) for ja, zh in spec["glossary"]])
    return rows


def run(args):
    OUT.mkdir(parents=True, exist_ok=True)
    groups, inputs = load_groups(args.real)
    (OUT / "reference.json").write_text(json.dumps(groups[-1]["reference"], ensure_ascii=False))
    mode = "concurrent" if args.concurrent else "alone"
    started, translator, loaded, asr = time.perf_counter(), None, None, None
    pending = []
    for model in args.models:
        for condition in args.conditions:
            if condition == "gloss" and MODELS[model]["family"] != "hy":
                continue
            for cache in ("uncached", "cached"):
                path = OUT / "runs" / f"{model}.{condition}.{cache}.{mode}.json"
                if not path.exists():
                    pending.append((model, condition, cache, path))
    for number, (model, condition, cache, path) in enumerate(pending):
        if time.perf_counter() - started > args.budget:
            print(f"budget used, {len(pending) - number} combinations left", flush=True)
            break
        if loaded != model:
            if asr:
                asr.close()
                asr = None
            if translator:
                translator.close()
            asr = AsrLoad() if args.concurrent else None
            translator = (Plamo if MODELS[model]["family"] == "plamo" else Hy)(model)
            loaded = model
            translator.translate(False, "h0", "こんにちは。", "ja", "zh-hans", [], "", [])
            asr_alone = [asr.transcribe(n) for n in range(15)] if asr else None
            if asr:
                asr.thread.start()
        translator.reset()
        teacher = {}
        if cache == "cached":
            base = json.loads(path.with_name(path.name.replace(".cached.", ".uncached.")).read_text())
            teacher = {r["id"]: r["result"]["text"] for r in base["rows"]}
        asr_first = len(asr.requests) if asr else 0
        began = time.perf_counter()
        rows = run_suite(translator, condition, cache == "cached", groups, inputs, teacher)
        peak_mlx, footprint = translator.peaks()
        result = {"model": model, "condition": condition, "cache": cache, "mode": mode, "rows": rows,
                  "load_s": translator.load_s, "suite_s": time.perf_counter() - began,
                  "peak_mlx_gb": peak_mlx, "peak_footprint_gb": footprint,
                  "memory_after": memory_state(), "examples": translator.examples}
        if asr:
            result["asr_alone"] = asr_alone
            result["asr_concurrent"] = asr.requests[asr_first:]
            result["asr_error"] = asr.error
        translator.examples = {}
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(result, ensure_ascii=False))
        print(f"{path.name}: {result['suite_s']:.0f}s", flush=True)
    else:
        print("all done", flush=True)
    if asr:
        asr.close()
    if translator:
        translator.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--real", required=True, help="a session's transcript.jsonl (private, outputs stay in data/)")
    ap.add_argument("--models", nargs="+", default=list(MODELS))
    ap.add_argument("--conditions", nargs="+", default=list(CONDITIONS))
    ap.add_argument("--budget", type=float, default=1e9)
    ap.add_argument("--concurrent", action="store_true")
    run(ap.parse_args())


if __name__ == "__main__":
    main()
