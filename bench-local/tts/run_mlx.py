"""mlx-audio TTS runner. usage: run_mlx.py <name> <hf_repo> [json generate-kwargs]"""
import json
import sys
import time

import mlx.core as mx
import numpy as np
import soundfile as sf

import common

name, repo = sys.argv[1], sys.argv[2]
kwargs = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}

t0 = time.perf_counter()
from mlx_audio.tts.utils import load_model  # noqa: E402

model = load_model(repo)
cold = time.perf_counter() - t0


def synth(text, path):
    start = time.perf_counter()
    chunks, ttfa, sr = [], None, None
    for r in model.generate(text=text, **kwargs):
        mx.eval(r.audio)
        if ttfa is None:
            ttfa = time.perf_counter() - start
        chunks.append(np.array(r.audio).reshape(-1))
        sr = r.sample_rate
    sf.write(str(path), np.concatenate(chunks), sr)
    return ttfa


import os  # noqa: E402

common.run_bench(name, synth, cold, extra={"repo": repo, "kwargs": kwargs})
