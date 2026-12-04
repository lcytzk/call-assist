"""Writes <run>/transcripts-cloud.md from cloud.mts results and the local runs; uploads nothing."""

import json
import sys
from pathlib import Path

from bench import cell, clock, pct

LOCAL = [
    "qwen3-asr-1.7b-8bit",
    "qwen3-asr-1.7b-8bit-mlxq3",
    "whisper-large-v3-turbo",
    "voxtral-mini-4b-realtime-4bit",
    "sensevoice-small",
]
BATCH = {
    "elevenlabs": "ElevenLabs scribe_v2 batch",
}
REALTIME = {
    "elevenlabs": "ElevenLabs realtime",
    "qwen-livetranslate": "LiveTranslate (ja source)",
    "qwen-audio-3.1": "qwen-audio-3.1-asr-flash-streaming",
}


TOO_SLOW = {"qwen-livetranslate", "qwen-audio-3.1"}
DROPPED = [
    "LiveTranslate: text fell 50 s or more behind live audio; no column. 0600 got no completed utterance, 2400 one.",
    "qwen-audio-3.1-asr-flash-streaming: 0600 finals arrived 53-177 s after the utterance ended and covered only "
    "the first 83 s of 300 s; no column. 2400 was stopped before finishing and has no result.",
    "qwen-audio-3.1-asr-flash batch: median 11-15 s per segment; stopped.",
    "qwen3-asr-flash batch: refused (400, account overdue-payment). qwen3-asr-flash-realtime: not run.",
]


def load(path):
    return json.loads(path.read_text()) if path.exists() else None


def finals_of(data):
    timing = {e["segmentId"]: e for e in data["events"] if e["type"] == "timing"}
    out = []
    for e in data["events"]:
        if e["type"] != "final":
            continue
        t = timing.get(e["segmentId"])
        span = t or e
        out.append(
            {
                "text": e["text"],
                "start": span["startMs"] / 1000,
                "end": span["endMs"] / 1000,
                "provider_timed": bool(t) or e["timing"] == "provider",
                "after_end": (e["receivedAt"] - data["startedAt"] - span["endMs"]) / 1000,
            }
        )
    return out


def align(finals, segments):
    """Each final goes to the row it overlaps most; one reaching into other rows says which."""
    rows = [[] for _ in segments]
    for f in finals:
        overlap = [min(f["end"], s["end_s"]) - max(f["start"], s["start_s"]) for s in segments]
        best = max(range(len(segments)), key=lambda i: overlap[i])
        if overlap[best] <= 0:
            best = min(range(len(segments)), key=lambda i: abs(segments[i]["end_s"] - f["end"]))
        covered = [i for i, o in enumerate(overlap) if o > 0.5]
        note = f" [#{covered[0]}-{covered[-1]}]" if len(covered) > 1 else ""
        rows[best].append(f["text"] + note)
    return [" / ".join(r) for r in rows]


def report(run):
    segments = load(run / "segments.json")
    columns, summary_batch, summary_rt = [], [], []
    errors = []

    for name in LOCAL:
        data = load(run / f"{name}.json")
        if data:
            columns.append((f"local {name}", [r["text"] for r in data["segments"]]))

    for key, label in BATCH.items():
        data = load(run / "cloud" / f"batch-{key}.json")
        if not data:
            continue
        rows = data["rows"]
        failed = [r["error"] for r in rows if r.get("error")]
        if failed:
            errors.append(f"- {label}: {len(failed)} of {len(rows)} requests failed: {failed[0]}")
        texts = [r.get("error") or r["text"] for r in rows]
        if len(failed) < len(rows):
            columns.append((label, texts + ["-"] * (len(segments) - len(texts))))
        ok = [r["ms"] / 1000 for r in rows if not r.get("error")]
        summary_batch.append(
            f"| {label} | {len(ok)}/{len(segments)} | {pct(ok, 50)} | {pct(ok, 90)} | {pct(ok, 100)} "
            f"| {sum(r['audioSeconds'] for r in rows):.1f} |"
        )

    for key, label in REALTIME.items():
        data = load(run / "cloud" / f"realtime-{key}.json")
        if not data:
            continue
        finals, r = finals_of(data), data["result"]
        if key not in TOO_SLOW:
            columns.append((label, align(finals, segments)))
        first, final = r["firstPartialMs"], r["finalMs"]
        timed = [f["after_end"] for f in finals if f["provider_timed"]]
        ms = lambda p, q: f"{p[q] / 1000:.2f}" if q in p else "-"
        summary_rt.append(
            f"| {label} | {r['finals']}/{r['speechSpans']} | {ms(first, 'p50')} / {ms(first, 'p90')} ({first['count']}) "
            f"| {ms(final, 'p50')} / {ms(final, 'p90')} ({final['count']}) "
            f"| {pct(timed, 50)} / {pct(timed, 90)} ({len(timed)}) "
            f"| {r['reconnects']} | {len(r['errors'])} | {data['uploadedSeconds']:.1f} |"
        )
        errors += [f"- {label}: {message}" for message in r["errors"]]

    offset = segments[0]["offset_s"]
    out = [
        f"# {run.name}: cloud vs local",
        "",
        "## Batch (one request per segment; latency = request round trip)",
        "",
        "| service | ok | p50 s | p90 s | max s | audio s uploaded |",
        "|---|---|---|---|---|---|",
        *summary_batch,
        "",
        "## Realtime (1x, ja, no topic or keyterms)",
        "",
        "first text / final: the app bench's own metrics, against its energy detector's speech spans. "
        "after utterance end: final received minus the end time the provider reported. (n) = samples.",
        "",
        "| service | finals/speech spans | first text p50/p90 s | final p50/p90 s | after utterance end p50/p90 s "
        "| reconnects | errors | audio s uploaded |",
        "|---|---|---|---|---|---|---|---|",
        *summary_rt,
        *(["", "## Errors", "", *errors] if errors else []),
        "",
        "## Dropped",
        "",
        *[f"- {note}" for note in DROPPED],
        "",
        "## Transcripts",
        "",
        "Realtime services cut their own utterances: each is put in the row it overlaps most, "
        "and [#a-b] marks one that covers several rows.",
        "",
        "| # | time | " + " | ".join(c[0] for c in columns) + " |",
        "|---" * (len(columns) + 2) + "|",
    ]
    for i, s in enumerate(segments):
        row = [str(i), f"{clock(offset + s['start_s'])}-{clock(offset + s['end_s'])}"]
        row += [cell(texts[i]) for _, texts in columns]
        out.append("| " + " | ".join(row) + " |")
    (run / "transcripts-cloud.md").write_text("\n".join(out) + "\n")
    print("\n".join(out[: out.index("## Transcripts")]))


for arg in sys.argv[1:]:
    report(Path(arg).resolve())
