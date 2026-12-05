"""Transcribe every wav back with mlx-whisper and flag likely misreadings (similarity against the kanji text; heuristic only)."""
import difflib
import json
import re
import sys

import mlx_whisper

import common

REPO = "mlx-community/whisper-large-v3-turbo"


def norm(t):
    return re.sub(r"[\s、。，,.！？!?（）()「」\-]", "", t)


out = {}
for mdir in sorted(p for p in common.RESULTS.iterdir() if (p / "metrics.json").exists()):
    for s in common.SENTENCES:
        for suffix, _ in common.variants():
            wav = mdir / f"{s['id']}{suffix}.wav"
            if not wav.exists():
                continue
            heard = mlx_whisper.transcribe(str(wav), path_or_hf_repo=REPO, language="ja")["text"]
            ratio = difflib.SequenceMatcher(None, norm(s["text"]), norm(heard)).ratio()
            out[f"{mdir.name}/{s['id']}{suffix}"] = {"heard": heard, "similarity": round(ratio, 2)}
            print(mdir.name, s["id"] + suffix, round(ratio, 2), heard, flush=True)
(common.DATA / "asr_check.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
