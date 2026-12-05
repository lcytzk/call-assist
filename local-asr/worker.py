"""Qwen3-ASR behind stdin/stdout: a JSON header line plus raw 16 kHz s16le audio in, a JSON line out."""

import ctypes
import json
import os
import re
import sys
import threading
import time

# stdout carries the protocol only; whatever the libraries print goes to stderr
protocol = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)

SAMPLE_RATE = 16000
CACHE_LIMIT = 256 << 20
SPEECH_ON = 0.5
# the model answers "はい。" or loops on silence and noise, so such audio never reaches it
MIN_SPEECH_S = 0.15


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


def has_speech(vad_class, audio):
    """Silero on a level-normalised copy: phone audio can be tens of dB below full scale."""
    peak = float(abs(audio).max()) if len(audio) else 0.0
    if peak < 1e-4:
        return False
    vad = vad_class(SAMPLE_RATE)
    size = vad.window_size_samples
    loud = audio * (0.7 / peak)
    voiced = sum(vad.process(bytearray(loud[i : i + size].tobytes())) >= SPEECH_ON for i in range(0, len(loud) - size + 1, size))
    return voiced * size >= MIN_SPEECH_S * SAMPLE_RATE


def main():
    threading.Thread(target=exit_with_parent, daemon=True).start()
    repo, revision = sys.argv[1:3]

    import mlx.core as mx
    import numpy as np
    from huggingface_hub import snapshot_download
    from mlx_audio.stt import load
    from silero_vad_lite import SileroVAD

    if mx.default_device().type != mx.DeviceType.gpu:
        raise SystemExit("MLX 没有用上 GPU")
    mx.set_cache_limit(CACHE_LIMIT)
    model = load(snapshot_download(repo, revision=revision, local_files_only=True))
    mx.eval(model.parameters())

    def transcribe(audio, language="Japanese"):
        # speech is under 10 tokens a second, so a runaway loop is cut off early
        limit = 16 + int(12 * len(audio) / SAMPLE_RATE)
        text = model.generate(mx.array(audio), language=language, max_tokens=limit).text.strip()
        # a phrase said five times over is the decoder looping; short mimetic words (ペラペラ) stay
        return re.sub(r"(.{4,30}?)\1{4,}", r"\1", text)

    for seconds in (1, 8):
        transcribe(np.zeros(seconds * SAMPLE_RATE, dtype=np.float32))
    send({"event": "ready", "peakGb": peak_footprint_gb()})

    stdin = sys.stdin.buffer
    while line := stdin.readline():
        request = json.loads(line)
        raw = stdin.read(request["bytes"])
        if len(raw) < request["bytes"]:
            break
        try:
            audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
            text = transcribe(audio, request.get("language", "Japanese")) if has_speech(SileroVAD, audio) else ""
            send({"id": request["id"], "text": text, "peakGb": peak_footprint_gb()})
        except Exception as error:
            send({"id": request["id"], "error": str(error)})


if __name__ == "__main__":
    main()
