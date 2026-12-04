import argparse
import json
import os
import subprocess
import sys
import time
import wave
from datetime import datetime
from pathlib import Path

import numpy as np

from models import MODELS
from segment import SR, segment
from system import load_snapshot

HERE = Path(__file__).resolve().parent


def convert(source, start, duration, target):
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-ss", str(start)]
    if duration > 0:
        cmd += ["-t", str(duration)]
    cmd += ["-i", str(source), "-vn", "-ac", "1", "-ar", str(SR), "-c:a", "pcm_s16le", str(target)]
    subprocess.run(cmd, check=True)
    with wave.open(str(target)) as w:
        pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    return pcm.astype(np.float32) / 32768.0


def clock(seconds):
    m, s = divmod(seconds, 60)
    return f"{int(m):02d}:{s:04.1f}"


def pct(values, q):
    return f"{np.percentile(values, q):.2f}" if values else "-"


def gb(value):
    return f"{value:.2f}" if value is not None else "-"


def cell(text):
    return text.replace("|", "\\|").replace("\n", " ") or "(empty)"


def write_reports(run_dir, meta, segments, results, failures):
    names = list(results)
    streamed = [n for n in names if any("streaming" in r for r in results[n]["segments"])]
    columns = []
    for n in names:
        columns.append((n, n, False))
        if n in streamed:
            columns.append((f"{n} STREAMING", n, True))
    lines = ["| # | time | " + " | ".join(c[0] for c in columns) + " |", "|---" * (len(columns) + 2) + "|"]
    for i, seg in enumerate(segments):
        offset = seg["offset_s"]
        row = [str(i), f"{clock(offset + seg['start_s'])}-{clock(offset + seg['end_s'])}"]
        for _, n, is_stream in columns:
            rows = results[n]["segments"]
            r = rows[i] if i < len(rows) else None
            if r is None or (is_stream and "streaming" not in r):
                row.append("-")
            else:
                row.append(cell(r["streaming"]["text"] if is_stream else r["error"] or r["text"]))
        lines.append("| " + " | ".join(row) + " |")
    (run_dir / "transcripts.md").write_text("\n".join(lines) + "\n")

    durations = [s["end_s"] - s["start_s"] for s in segments]
    out = [
        f"# {run_dir.name}",
        "",
        f"- source: {meta['source']} (start {meta['start']}s, {meta['audio_s']:.1f}s used)",
        f"- language: {meta['language']}",
        "- MLX buffer cache capped at 2 GB for every model",
        f"- segments: {len(segments)}, {sum(durations):.1f}s total, "
        f"median {pct(durations, 50)}s, max {max(durations):.1f}s",
        "",
        "## Utterance mode (latency = wait after the segment ends)",
        "",
        "| model | p50 s | p90 s | max s | RTF p50 | RTF total | load s | warm-up s | peak footprint GB | peak MLX GB |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for n, r in results.items():
        ok = [s for s in r["segments"] if not s["error"]]
        lat = [s["proc_s"] for s in ok]
        total = sum(lat) / sum(s["audio_s"] for s in ok) if ok else float("nan")
        out.append(
            f"| {n} | {pct(lat, 50)} | {pct(lat, 90)} | {pct(lat, 100)} | {pct([s['rtf'] for s in ok], 50)} "
            f"| {total:.3f} | {r['load_s']:.2f} | {r['warmup_s']:.2f} | {gb(r.get('peak_footprint_gb'))} "
            f"| {gb(r.get('peak_mlx_gb'))} |"
        )
    if streamed:
        out += [
            "",
            "## Real-time streaming (audio fed at 1x)",
            "",
            "first partial: from segment start (segment has up to 0.2 s lead-in) and from VAD speech onset. "
            "finalize: from last audio sample to final text.",
            "",
            "| model | delay ms / chunk s | first p50 | first p90 | after onset p50 | after onset p90 | finalize p50 | finalize p90 | max backlog s | footprint GB incl. streaming |",
            "|---|---|---|---|---|---|---|---|---|---|",
        ]
        for n in streamed:
            r = results[n]
            s = [x["streaming"] for x in r["segments"] if "streaming" in x]
            first = [x["first_partial_s"] for x in s if x["first_partial_s"] is not None]
            onset = [x["first_partial_after_onset_s"] for x in s if "first_partial_after_onset_s" in x]
            fin = [x["finalize_s"] for x in s]
            out.append(
                f"| {n} | {r.get('streaming_delay_ms') or r.get('streaming_chunk_s')} | {pct(first, 50)} | {pct(first, 90)} | {pct(onset, 50)} "
                f"| {pct(onset, 90)} | {pct(fin, 50)} | {pct(fin, 90)} "
                f"| {max(x['max_feed_backlog_s'] for x in s):.2f} | {gb(r.get('peak_footprint_gb_incl_streaming'))} |"
            )
    out += [
        "",
        "Streaming is genuine incremental audio input fed at 1x, one session per VAD segment: Voxtral "
        "(mlx-audio session) and Qwen3-ASR via mlx-qwen3-asr (re-decodes the growing window every chunk). "
        "Qwen3-ASR in mlx-audio only streams output tokens from complete audio; Whisper and SenseVoice "
        "have no streaming here and are not simulated. Voxtral has no language option (always auto).",
        "",
        "## Repos",
        "",
        *[f"- {n}: {s['repo']}@{s['revision']}" for n, s in MODELS.items() if n in meta["models"]],
    ]
    if failures:
        out += ["", "## Failures", "", *[f"- {n}: see {n}.log" for n in failures]]
    out += ["", "## Load from other processes", ""]
    for label, snap in meta["load"].items():
        top = ", ".join(f"{p['name']}({p['pid']}) {p['cpu_pct']:.0f}%" for p in snap["top_cpu"])
        out.append(
            f"- {label}: GPU {snap['gpu_device_utilization_pct']}%, loadavg "
            f"{[round(x, 2) for x in snap['loadavg']]}, available {snap['memory_available_gb']} GB, "
            f"swap {snap['swap_used_gb']} GB; top CPU: {top}"
        )
    (run_dir / "summary.md").write_text("\n".join(out) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio", type=Path)
    ap.add_argument("--start", type=float, default=0)
    ap.add_argument("--duration", type=float, default=180, help="seconds; 0 = to the end")
    ap.add_argument("--language", choices=["ja", "auto"], default="ja")
    ap.add_argument("--models", nargs="+", choices=list(MODELS), default=list(MODELS))
    ap.add_argument("--min-silence", type=float, default=0.5)
    ap.add_argument("--max-segment", type=float, default=20)
    ap.add_argument("--no-streaming", action="store_true")
    ap.add_argument("--name")
    args = ap.parse_args()

    run_name = args.name or f"{datetime.now():%Y%m%d-%H%M%S}-{args.audio.stem[:30]}"
    run_dir = HERE / "data" / "results" / run_name
    run_dir.mkdir(parents=True, exist_ok=True)

    audio = convert(args.audio.resolve(), args.start, args.duration, run_dir / "audio.wav")
    segments = [
        {
            "start_sample": s,
            "end_sample": e,
            "speech_start_sample": onset,
            "start_s": s / SR,
            "end_s": e / SR,
            "offset_s": args.start,
        }
        for s, e, onset in segment(audio, args.min_silence, args.max_segment)
    ]
    if not segments:
        sys.exit("no speech found")
    (run_dir / "segments.json").write_text(json.dumps(segments, indent=2))
    print(f"{len(segments)} segments -> {run_dir}", flush=True)

    meta = {
        "source": args.audio.name,
        "start": args.start,
        "audio_s": len(audio) / SR,
        "language": args.language,
        "models": args.models,
        "load": {"before run": load_snapshot()},
    }
    env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
    results, failures = {}, []
    for name in args.models:
        meta["load"][f"before {name}"] = load_snapshot()
        cmd = [sys.executable, str(HERE / "worker.py"), name, str(run_dir), "--language", args.language]
        if args.no_streaming:
            cmd.append("--no-streaming")
        (run_dir / f"{name}.json").unlink(missing_ok=True)
        with open(run_dir / f"{name}.log", "w") as log:
            proc = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            for line in proc.stdout:
                log.write(line)
                if line.startswith("["):
                    print(line, end="", flush=True)
            if proc.wait() != 0:
                failures.append(name)
                print(f"{name} FAILED, see {run_dir / (name + '.log')}", flush=True)
        result_file = run_dir / f"{name}.json"
        if result_file.exists():
            results[name] = json.loads(result_file.read_text())
        write_reports(run_dir, meta, segments, results, failures)
        time.sleep(3)
    meta["load"]["after run"] = load_snapshot()
    write_reports(run_dir, meta, segments, results, failures)
    (run_dir / "meta.json").write_text(json.dumps(meta, indent=2))
    print((run_dir / "summary.md").read_text())
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
