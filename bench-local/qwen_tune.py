"""One Qwen3-ASR configuration over the shared segments of the benchmark runs, in its own process."""

import argparse
import json
import threading
import time
from pathlib import Path

import mlx.core as mx
import numpy as np
from huggingface_hub import snapshot_download

from system import gpu_utilization, peak_footprint_bytes
from worker import SR, read_wav

REPOS = {
    "8bit": ("mlx-community/Qwen3-ASR-1.7B-8bit", "a8379a2e2f9e313c9292cdf1af4055ab56d50d55"),
    "4bit": ("mlx-community/Qwen3-ASR-1.7B-4bit", "78a389c776a5483b2d0d4ea5494e11012e0d6159"),
}
RUNS = Path(__file__).parent / "data" / "results"
TERMS = "日本語上手, ポッドキャスト, 一人会話, シャドーイング, ユウスケ, 考えの型"
# words that never occur in the audio: if they show up, the context is being hallucinated
DECOYS = "予約金, 個室, 愛育病院, キャンセル料"


def clips():
    out = []
    for run in ("podcast-0600", "podcast-2400"):
        audio = read_wav(RUNS / run / "audio.wav")
        for i, s in enumerate(json.loads((RUNS / run / "segments.json").read_text())):
            out.append((f"{run[-4:]}#{i}", audio[s["start_sample"] : s["end_sample"]]))
    return out


def loader(runtime, path, context):
    if runtime == "mlxaudio":
        from mlx_audio.stt import load

        model = load(path)
        mx.eval(model.parameters())
        kwargs = {"system_prompt": context} if context else {}
        return lambda a: model.generate(mx.array(a), language="Japanese", max_tokens=512, **kwargs).text.strip()
    from mlx_qwen3_asr import Session

    session = Session(path)
    mx.eval(session.model.parameters())
    return lambda a: session.transcribe(a, language="Japanese", context=context).text.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("runtime", choices=["mlxaudio", "mlxq3"])
    ap.add_argument("quant", choices=list(REPOS))
    ap.add_argument("--cache-gb", type=float, default=2.0)
    ap.add_argument("--context", choices=["none", "terms", "decoys"], default="none")
    ap.add_argument("--no-warmup", action="store_true")
    ap.add_argument("--noise", action="store_true", help="silence and noise inputs instead of speech")
    ap.add_argument("--idle", type=float, default=0, help="sleep this long, then time one clip again")
    args = ap.parse_args()
    context = {"none": "", "terms": TERMS, "decoys": DECOYS}[args.context]

    repo, rev = REPOS[args.quant]
    path = snapshot_download(repo, revision=rev, local_files_only=True)
    mx.set_cache_limit(int(args.cache_gb * (1 << 30)))
    t = time.perf_counter()
    run = loader(args.runtime, path, context)
    result = {"device": str(mx.default_device()), "load_s": time.perf_counter() - t, **vars(args), "rows": []}

    data = clips()
    if not args.no_warmup:
        t = time.perf_counter()
        run(np.zeros(SR, dtype=np.float32))
        result["warmup_silence_s"] = time.perf_counter() - t
    if args.noise:
        rng = np.random.default_rng(0)
        data = []
        for seconds in (0.3, 1, 3, 8, 18):
            n = int(seconds * SR)
            data.append((f"zeros-{seconds}", np.zeros(n, dtype=np.float32)))
            for level in (0.001, 0.02, 0.2):
                data.append((f"noise{level}-{seconds}", (rng.standard_normal(n) * level).astype(np.float32)))
            data.append((f"tone-{seconds}", (np.sin(np.arange(n) * 2 * np.pi * 440 / SR) * 0.2).astype(np.float32)))

    gpu, stop = [], threading.Event()

    def sample():
        while not stop.wait(0.2):
            gpu.append(gpu_utilization())

    threading.Thread(target=sample, daemon=True).start()
    for key, clip in data:
        t = time.perf_counter()
        text = run(clip)
        result["rows"].append({"key": key, "audio_s": len(clip) / SR, "proc_s": time.perf_counter() - t, "text": text})
    stop.set()
    if args.idle:
        time.sleep(args.idle)
        t = time.perf_counter()
        run(data[0][1])
        result["after_idle_s"] = time.perf_counter() - t

    proc = [r["proc_s"] for r in result["rows"]]
    result.update(
        n=len(proc),
        p50=float(np.percentile(proc, 50)),
        p90=float(np.percentile(proc, 90)),
        max=max(proc),
        first_s=proc[0],
        gpu_util_mean=float(np.mean([g for g in gpu if g is not None] or [0])),
        peak_mlx_gb=mx.get_peak_memory() / 1e9,
        peak_footprint_gb=(peak_footprint_bytes() or 0) / 1e9,
        active_gb=mx.get_active_memory() / 1e9,
        cache_gb_now=mx.get_cache_memory() / 1e9,
    )
    name = f"{args.runtime}-{args.quant}-c{args.cache_gb:g}-{args.context}{'-cold' if args.no_warmup else ''}{'-noise' if args.noise else ''}"
    out = RUNS / "qwen-tune"
    out.mkdir(exist_ok=True)
    (out / f"{name}.json").write_text(json.dumps(result, ensure_ascii=False, indent=1))
    print(name, json.dumps({k: v for k, v in result.items() if k != "rows"}))


if __name__ == "__main__":
    main()
