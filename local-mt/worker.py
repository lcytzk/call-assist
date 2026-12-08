"""PLaMo 3 Translate behind stdin/stdout: a JSON request line in; JSON lines out, the text so far and then the result.

A request says its direction: ja-zh (default) or zh-ja. Each direction keeps its own prompt cache, and so do standalone requests (no history, not part of the conversation), so none evicts another."""

import ctypes
import json
import os
import sys
import threading
import time

# stdout carries the protocol only; whatever the libraries print goes to stderr
protocol = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)

CACHE_LIMIT = 256 << 20
MAX_TOKENS = 512
# leave at least one uncached token for stream_generate
MIN_UNCACHED_TOKENS = 1
LANGUAGES = {"ja-zh": ("ja", "zh-hans"), "zh-ja": ("zh-hans", "ja")}


def send(message):
    protocol.write(json.dumps(message, ensure_ascii=False) + "\n")


def exit_with_parent():
    parent = os.getppid()
    while os.getppid() == parent:
        time.sleep(1)
    os._exit(0)


def peak_footprint_gb():
    """phys_footprint includes Metal allocations, which RSS does not."""
    buf = (ctypes.c_uint64 * 64)()
    ctypes.CDLL("/usr/lib/libproc.dylib").proc_pid_rusage(os.getpid(), 4, ctypes.byref(buf))
    return round(buf[30] / 1e9, 2)


def plain(text):
    """The chat template refuses its own control tokens inside the text."""
    return text.replace("<|plamo:", "").strip()


def main():
    threading.Thread(target=exit_with_parent, daemon=True).start()
    repo, revision = sys.argv[1:3]

    import mlx.core as mx
    from huggingface_hub import snapshot_download
    from mlx_lm import load, stream_generate
    from mlx_lm.models.cache import can_trim_prompt_cache, make_prompt_cache, trim_prompt_cache
    from mlx_lm.sample_utils import make_sampler

    if mx.default_device().type != mx.DeviceType.gpu:
        raise SystemExit("MLX 没有用上 GPU")
    mx.set_cache_limit(CACHE_LIMIT)
    path = snapshot_download(repo, revision=revision, local_files_only=True, ignore_patterns=["figures/*"])
    model, tokenizer = load(path, trust_remote_code=True, tokenizer_config={"trust_remote_code": True})
    mx.eval(model.parameters())
    for token in ("<|plamo:tag|>", "<|plamo:bos|>"):
        tokenizer.add_eos_token(token)

    def fresh_caches():
        return {(direction, standalone): (make_prompt_cache(model), []) for direction in LANGUAGES for standalone in (False, True)}

    caches = fresh_caches()
    sampler = make_sampler(temp=0)

    def translate(text, history, context, on_text, direction="ja-zh", standalone=False, speak=None):
        slot = (direction, standalone)
        cache, held = caches[slot]
        messages = []
        for original, translation in history:
            messages += [{"role": "user", "content": plain(original)}, {"role": "assistant", "content": plain(translation)}]
        messages.append({"role": "user", "content": plain(text)})
        source, target = LANGUAGES[direction]
        options = {"source_lang": source, "target_lang": target}
        speak = speak or {}
        if direction == "zh-ja":
            if speak.get("easy"):
                options["target_lang"] = "ja-easy"
            elif speak.get("form"):
                options["form"] = speak["form"]
            if speak.get("glossary"):
                options["glossary"] = [{"source": plain(term["source"]), "target": plain(term["target"])} for term in speak["glossary"]]
        if context and plain(context):
            options["context"] = plain(context)
        prompt = tokenizer.apply_chat_template(messages, add_generation_prompt=True, tokenize=False, **options)
        ids = tokenizer.encode(prompt, add_special_tokens=False)

        common = 0
        for a, b in zip(held, ids):
            if a != b:
                break
            common += 1
        common = min(common, max(0, len(ids) - MIN_UNCACHED_TOKENS))
        if common and can_trim_prompt_cache(cache):
            trim_prompt_cache(cache, cache[0].offset - common)
        else:
            common = 0
            cache = make_prompt_cache(model)

        output, generated = "", []
        for response in stream_generate(
            model, tokenizer, prompt=mx.array(ids[common:]), max_tokens=MAX_TOKENS, sampler=sampler, prompt_cache=cache
        ):
            generated.append(response.token)
            if response.text:
                output += response.text
                on_text(output)
        caches[slot] = (cache, (ids + generated)[: cache[0].offset])
        return output.strip()

    translate("こんにちは。", [], None, lambda _: None)
    translate("ご予約のお名前とお電話番号をお願いいたします。", [("こんにちは。", "你好。")], "電話で予約をしている。", lambda _: None)
    send({"event": "ready", "peakGb": peak_footprint_gb()})

    while line := sys.stdin.buffer.readline():
        request = json.loads(line)
        number = request["id"]
        try:
            text = translate(
                request["text"],
                request.get("history", []),
                request.get("context"),
                lambda so_far: send({"id": number, "delta": so_far.strip()}),
                request.get("direction", "ja-zh"),
                request.get("standalone", False),
                {key: request[key] for key in ("form", "easy", "glossary") if key in request},
            )
            send({"id": number, "text": text, "peakGb": peak_footprint_gb()})
        except Exception as error:
            caches = fresh_caches()
            send({"id": number, "error": str(error)})


if __name__ == "__main__":
    main()
