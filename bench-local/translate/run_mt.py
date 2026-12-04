"""PLaMo 3 Translate 2B (MLX 4-bit) latency and output benchmark."""

import argparse
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import mlx.core as mx
from huggingface_hub import snapshot_download
from mlx_lm import load, stream_generate
from mlx_lm.sample_utils import make_sampler

HERE = Path(__file__).resolve().parent
BENCH = HERE.parent
OUT = BENCH / "data" / "translate"
sys.path.insert(0, str(BENCH))
from models import MODELS  # noqa: E402
from system import peak_footprint_bytes  # noqa: E402

REPO = "pfnet/plamo-3-translate-2b-MLX-4bit"
REVISION = "b37bcfc26711a619f4e58abafc77262a8425483c"
HISTORY_PAIRS = 8


class Translator:
    def __init__(self):
        mx.set_cache_limit(256 << 20)
        path = snapshot_download(REPO, revision=REVISION, local_files_only=True)
        start = time.perf_counter()
        self.model, self.tokenizer = load(
            path, trust_remote_code=True, tokenizer_config={"trust_remote_code": True}
        )
        mx.eval(self.model.parameters())
        self.load_s = time.perf_counter() - start
        for token in ("<|plamo:tag|>", "<|plamo:bos|>"):
            self.tokenizer.add_eos_token(token)
        self.example_prompts = {}

    def translate(self, text, source, target, history=(), context=None, glossary=None):
        messages = []
        for src, tgt in list(history)[-HISTORY_PAIRS:]:
            messages += [{"role": "user", "content": src}, {"role": "assistant", "content": tgt}]
        messages.append({"role": "user", "content": text})
        options = {"source_lang": source, "target_lang": target}
        if target == "ja":
            options["form"] = "polite"
        if context:
            options["context"] = context
        if glossary:
            options["glossary"] = [{"source": s, "target": t} for s, t in glossary]

        start = time.perf_counter()
        prompt = self.tokenizer.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=False, **options
        )
        output, ttft, last = "", None, None
        for response in stream_generate(
            self.model, self.tokenizer, prompt=prompt, max_tokens=512, sampler=make_sampler(temp=0)
        ):
            if ttft is None:
                ttft = time.perf_counter() - start
            output += response.text
            last = response
        total = time.perf_counter() - start
        self.example_prompts.setdefault(f"{source}-{target}-{'ctx' if context else 'plain'}-{len(messages) > 1}", prompt)
        return {
            "text": output.strip(),
            "total_s": total,
            "ttft_s": ttft,
            "prompt_tokens": last.prompt_tokens,
            "output_tokens": last.generation_tokens,
            "finish": last.finish_reason,
        }


def run_suite(translator, inputs):
    rows = []
    spec = inputs["podcast"]
    lines = []
    for name, first, end in spec["ranges"]:
        result = json.loads((BENCH / "data/results" / name / "qwen3-asr-1.7b-8bit.json").read_text())
        lines += [(f"{name}#{s['index']}", s["text"]) for s in result["segments"][first:end]]
    groups = [("podcast", spec, [(i, "", t) for i, t in lines])]
    for d in inputs["dialogues"]:
        groups.append((d["id"], d, [(f"{d['id']}#{n}", who, t) for n, (who, t) in enumerate(d["turns"], 1)]))

    done = {}
    for group, spec, turns in groups:
        history, previous_clip = [], None
        for row_id, who, text in turns:
            clip = row_id.split("#")[0]
            if previous_clip not in (None, clip):
                history = []
            previous_clip = clip
            plain = translator.translate(text, "ja", "zh-hans")
            ctx = translator.translate(text, "ja", "zh-hans", history, spec["context"], spec["glossary"])
            history.append((text, ctx["text"]))
            rows.append({"set": "A" if group == "podcast" else "B", "group": group, "id": row_id,
                         "who": who, "source": text, "plain": plain, "context": ctx})
        done[group] = history

    for n, item in enumerate(inputs["chinese"], 1):
        spec = next(d for d in inputs["dialogues"] if d["id"] == item["dialogue"])
        history = [(zh, ja) for ja, zh in done[item["dialogue"]][: item["after"]]]
        glossary = [(zh, ja) for ja, zh in spec["glossary"]]
        plain = translator.translate(item["text"], "zh-hans", "ja")
        ctx = translator.translate(item["text"], "zh-hans", "ja", history, spec["context"], glossary)
        rows.append({"set": "C", "group": item["dialogue"], "id": f"zh#{n} ({item['dialogue']} after {item['after']})",
                     "who": "user", "source": item["text"], "plain": plain, "context": ctx})
    return rows


class AsrLoad:
    """The app's own ASR worker, fed podcast segments back to back as a worst case."""

    def __init__(self):
        spec = MODELS["qwen3-asr-1.7b-8bit"]
        self.process = subprocess.Popen(
            [str(BENCH / "data/venv/bin/python"), str(BENCH.parent / "local-asr/worker.py"), spec["repo"], spec["revision"]],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, env={**os.environ, "HF_HOME": str(BENCH.parent / "data/local-asr/hf")},
        )
        self.ready = self._read()
        self.requests, self.stop, self.error = [], threading.Event(), None
        self.clips = []
        for name in ("podcast-0600", "podcast-2400"):
            directory = BENCH / "data/results" / name
            wav = (directory / "audio.wav").read_bytes()
            pcm = wav[wav.index(b"data") + 8 :]
            for s in json.loads((directory / "segments.json").read_text()):
                self.clips.append(pcm[2 * s["start_sample"] : 2 * s["end_sample"]])
        self.thread = threading.Thread(target=self._loop)

    def _read(self):
        return json.loads(self.process.stdout.readline())

    def transcribe(self, number):
        clip = self.clips[number % len(self.clips)]
        start = time.perf_counter()
        header = json.dumps({"id": number, "bytes": len(clip)}) + "\n"
        self.process.stdin.write(header.encode() + clip)
        self.process.stdin.flush()
        reply = self._read()
        if "error" in reply:
            self.error = reply["error"]
        return {"proc_s": time.perf_counter() - start, "audio_s": len(clip) / 32000, "peak_gb": reply.get("peakGb")}

    def _loop(self):
        number = 0
        while not self.stop.is_set():
            self.requests.append(self.transcribe(number))
            number += 1

    def close(self):
        self.stop.set()
        if self.thread.is_alive():
            self.thread.join()
        self.process.stdin.close()
        self.process.wait()


def memory_state():
    swap = subprocess.check_output(["sysctl", "-n", "vm.swapusage"], text=True).strip()
    stats = subprocess.check_output(["vm_stat"], text=True)
    counters = {}
    for line in stats.splitlines()[1:]:
        key, value = line.split(":")
        counters[key.strip('"')] = int(value.strip().rstrip("."))
    pressure = subprocess.check_output(["memory_pressure", "-Q"], text=True).strip().splitlines()[-1]
    return {"swap": swap, "swapins": counters["Swapins"], "swapouts": counters["Swapouts"], "pressure": pressure}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["alone", "concurrent"])
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    inputs = json.loads((HERE / "inputs.json").read_text())
    result = {"mode": args.mode, "repo": REPO, "revision": REVISION, "memory_before": memory_state()}

    asr = AsrLoad() if args.mode == "concurrent" else None
    translator = Translator()
    result["load_s"] = translator.load_s
    start = time.perf_counter()
    translator.translate("こんにちは。", "ja", "zh-hans")
    result["warmup_s"] = time.perf_counter() - start
    mx.reset_peak_memory()
    if asr:
        result["asr_alone"] = [asr.transcribe(n) for n in range(15)]
        result["memory_both_loaded"] = memory_state()
        asr.thread.start()

    start = time.perf_counter()
    result["rows"] = run_suite(translator, inputs)
    result["suite_s"] = time.perf_counter() - start
    result["memory_after"] = memory_state()
    result["peak_mlx_gb"] = mx.get_peak_memory() / 1e9
    footprint = peak_footprint_bytes()
    result["peak_footprint_gb"] = footprint / 1e9 if footprint else None
    if asr:
        asr.close()
        result["asr_concurrent"] = asr.requests
        result["asr_error"] = asr.error
    result["example_prompts"] = translator.example_prompts
    (OUT / f"{args.mode}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
