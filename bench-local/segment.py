import numpy as np
from silero_vad_lite import SileroVAD

SR = 16000
SPEECH_ON = 0.5
SPEECH_OFF = 0.35
PAD_S = 0.2
MIN_SPEECH_S = 0.25


def speech_probabilities(audio):
    vad = SileroVAD(SR)
    n = vad.window_size_samples
    frames = len(audio) // n
    probs = [vad.process(bytearray(audio[i * n : (i + 1) * n].tobytes())) for i in range(frames)]
    return np.array(probs), n


def segment(audio, min_silence_s=0.5, max_s=20.0):
    """Returns (start, end, speech_start) sample triples."""
    probs, n = speech_probabilities(audio)
    min_silence = round(min_silence_s * SR / n)
    max_frames = int((max_s - 2 * PAD_S) * SR / n)
    spans, start, last_speech = [], None, 0
    i = 0
    while i < len(probs):
        p = probs[i]
        if start is None:
            if p >= SPEECH_ON:
                start = last_speech = i
        else:
            if p >= SPEECH_OFF:
                last_speech = i
            if i - last_speech >= min_silence:
                spans.append((start, last_speech + 1))
                start = None
            elif i - start >= max_frames:
                # no pause long enough: cut at the quietest point of the last third
                lo = start + 2 * max_frames // 3
                cut = lo + int(np.argmin(probs[lo : i + 1]))
                spans.append((start, cut))
                start, i, last_speech = cut, cut, cut
        i += 1
    if start is not None:
        spans.append((start, last_speech + 1))

    spans = [(a * n, b * n) for a, b in spans if (b - a) * n >= MIN_SPEECH_S * SR]
    out = []
    for k, (a, b) in enumerate(spans):
        lo = (spans[k - 1][1] + a) // 2 if k else 0
        hi = (b + spans[k + 1][0]) // 2 if k + 1 < len(spans) else len(audio)
        s = max(lo, a - int(PAD_S * SR))
        e = min(hi, b + int(PAD_S * SR))
        out.append((s, e, a))
    return out
