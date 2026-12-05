import json
import os
import sys
import time
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from system import peak_footprint_bytes  # noqa: E402

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data" / "tts"
RESULTS = DATA / "results"
SENTENCES = json.loads((HERE / "sentences.json").read_text())


def variants():
    """(suffix, field) pairs: kanji text and kana reading."""
    return [("", "text"), ("-kana", "kana")]


def out_dir(model):
    d = RESULTS / model
    d.mkdir(parents=True, exist_ok=True)
    return d


def wav_seconds(path):
    with wave.open(str(path)) as w:
        return w.getnframes() / w.getframerate()


def run_bench(model, synth, cold_start_s, pid=None, extra=None):
    """synth(text, wav_path) -> time_to_first_audio_s or None. Warms up on the first sentence."""
    d = out_dir(model)
    tw = time.perf_counter()
    synth(SENTENCES[0]["text"], d / "_warmup.wav")
    warmup_s = time.perf_counter() - tw
    rows = []
    for s in SENTENCES:
        for suffix, field in variants():
            path = d / f"{s['id']}{suffix}.wav"
            row = {"id": s["id"], "variant": field, "input": s[field]}
            try:
                t0 = time.perf_counter()
                ttfa = synth(s[field], path)
                wall = time.perf_counter() - t0
                dur = wav_seconds(path)
                row.update(wall_s=wall, ttfa_s=ttfa if ttfa is not None else wall, audio_s=dur, rtf=wall / dur if dur else None)
            except Exception as e:  # noqa: BLE001
                row["error"] = f"{type(e).__name__}: {e}"
            rows.append(row)
            print(model, row, flush=True)
    (d / "_warmup.wav").unlink(missing_ok=True)
    peak = peak_footprint_bytes(pid)
    result = {"model": model, "cold_start_s": cold_start_s, "first_call_s": warmup_s, "peak_footprint_mb": peak / 1e6 if peak else None, "rows": rows, **(extra or {})}
    (d / "metrics.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
