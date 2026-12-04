"""Runs one model over the shared segments, in its own process so memory peaks are per model."""

import argparse
import json
import time
import wave
from pathlib import Path

import mlx.core as mx
import numpy as np
from huggingface_hub import snapshot_download

from models import MODELS
from system import peak_footprint_bytes

SR = 16000
CHUNK = int(0.08 * SR)
QWEN_CHUNK_S = 2.0
MLX_CACHE_LIMIT = 2 << 30


def read_wav(path):
    with wave.open(str(path)) as w:
        pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    return pcm.astype(np.float32) / 32768.0


def load_qwen(path, lang):
    from mlx_audio.stt import load

    model = load(path)
    mx.eval(model.parameters())
    language = "Japanese" if lang == "ja" else None

    def run(audio):
        out = model.generate(mx.array(audio), language=language, max_tokens=512)
        return out.text.strip(), {"language": getattr(out, "language", None)}

    return model, run, None, {}


def load_whisper(path, lang):
    import mlx_whisper
    from mlx_whisper.transcribe import ModelHolder

    model = ModelHolder.get_model(path, mx.float16)
    mx.eval(model.parameters())

    def run(audio):
        out = mlx_whisper.transcribe(
            audio,
            path_or_hf_repo=path,
            language="ja" if lang == "ja" else None,
            condition_on_previous_text=False,
        )
        temps = [s["temperature"] for s in out["segments"]]
        return out["text"].strip(), {
            "language": out["language"],
            "max_fallback_temperature": max(temps, default=0.0),
        }

    return model, run, None, {}


def load_voxtral(path, lang):
    from mlx_audio.stt import load

    model = load(path)
    mx.eval(model.parameters())

    def run(audio):
        out = model.generate(mx.array(audio), max_tokens=1024)
        return out.text.strip(), {}

    def stream(audio):
        return stream_voxtral_realtime(model, audio)

    return model, run, stream, {"streaming_delay_ms": model.config.transcription_delay_ms}


def load_sensevoice(path, lang):
    from mlx_audio.stt import load

    model = load(path)
    mx.eval(model.parameters())

    def run(audio):
        out = model.generate(mx.array(audio), language=lang, use_itn=True)
        return out.text.strip(), {"language": out.language}

    return model, run, None, {}


def load_qwen_mlxq3(path, lang):
    from mlx_qwen3_asr import Session

    session = Session(path)
    mx.eval(session.model.parameters())
    language = "Japanese" if lang == "ja" else None

    def run(audio):
        out = session.transcribe(audio, language=language)
        return out.text.strip(), {"language": out.language}

    def stream(audio):
        return stream_qwen_realtime(session, audio, language)

    return session, run, stream, {"streaming_chunk_s": QWEN_CHUNK_S}


LOADERS = {
    "qwen3-asr-1.7b-8bit": load_qwen,
    "whisper-large-v3-turbo": load_whisper,
    "voxtral-mini-4b-realtime-4bit": load_voxtral,
    "sensevoice-small": load_sensevoice,
    "qwen3-asr-1.7b-8bit-mlxq3": load_qwen_mlxq3,
}


def stream_voxtral_realtime(model, audio):
    """Feeds audio no faster than it would arrive from a live speaker."""
    session = model.create_streaming_session(max_tokens=1024)
    duration = len(audio) / SR
    fed, closed, first_partial, text = 0, False, None, ""
    max_backlog = 0.0
    start = time.perf_counter()
    while not session.done:
        elapsed = time.perf_counter() - start
        arrived = min(len(audio), int(elapsed * SR) // CHUNK * CHUNK)
        if elapsed >= duration:
            arrived = len(audio)
        if arrived > fed:
            max_backlog = max(max_backlog, (arrived - fed) / SR)
            session.feed(audio[fed:arrived])
            fed = arrived
        if fed == len(audio) and not closed:
            session.close()
            closed = True
        deltas = session.step(max_decode_tokens=4)
        for delta in deltas:
            text += delta
            if first_partial is None and delta.strip():
                first_partial = time.perf_counter() - start
        if not deltas and not closed:
            time.sleep(0.005)
    total = time.perf_counter() - start
    mx.clear_cache()
    return {
        "text": text.strip(),
        "first_partial_s": first_partial,
        "finalize_s": total - duration,
        "max_feed_backlog_s": max_backlog,
    }


def stream_qwen_realtime(session, audio, language):
    duration = len(audio) / SR
    chunk = int(QWEN_CHUNK_S * SR)
    state = session.init_streaming(language=language, chunk_size_sec=QWEN_CHUNK_S)
    fed, first_partial, max_backlog = 0, None, 0.0
    start = time.perf_counter()
    while fed < len(audio):
        end = min(len(audio), fed + chunk)
        wait = end / SR - (time.perf_counter() - start)
        if wait > 0:
            time.sleep(wait)
        max_backlog = max(max_backlog, min(duration, time.perf_counter() - start) - end / SR)
        state = session.feed_audio(audio[fed:end], state)
        fed = end
        if first_partial is None and state.text.strip():
            first_partial = time.perf_counter() - start
    state = session.finish_streaming(state)
    total = time.perf_counter() - start
    if first_partial is None and state.text.strip():
        first_partial = total
    return {
        "text": state.text.strip(),
        "first_partial_s": first_partial,
        "finalize_s": total - duration,
        "max_feed_backlog_s": max_backlog,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("name", choices=list(LOADERS))
    ap.add_argument("run_dir", type=Path)
    ap.add_argument("--language", choices=["ja", "auto"], default="ja")
    ap.add_argument("--no-streaming", action="store_true")
    args = ap.parse_args()

    spec = MODELS[args.name]
    path = snapshot_download(spec["repo"], revision=spec["revision"], local_files_only=True)
    audio = read_wav(args.run_dir / "audio.wav")
    segments = json.loads((args.run_dir / "segments.json").read_text())
    clips = [audio[s["start_sample"] : s["end_sample"]] for s in segments]

    import mlx_audio.stt  # noqa: F401  (library import time is not model load time)
    import mlx_whisper  # noqa: F401

    # unbounded, Voxtral streaming grew past 12 GB and swapped; a 1 GB cap halved its speed
    mx.set_cache_limit(MLX_CACHE_LIMIT)
    mx.reset_peak_memory()
    t = time.perf_counter()
    _model, run, stream, stream_info = LOADERS[args.name](path, args.language)
    load_s = time.perf_counter() - t

    t = time.perf_counter()
    run(clips[0])
    warmup_s = time.perf_counter() - t

    result = {
        "model": args.name,
        **spec,
        "language_setting": args.language,
        "language_forced": args.language == "ja" and not args.name.startswith("voxtral"),
        "load_s": load_s,
        "warmup_s": warmup_s,
        "segments": [],
    }
    out_file = args.run_dir / f"{args.name}.json"

    for i, (seg, clip) in enumerate(zip(segments, clips)):
        audio_s = len(clip) / SR
        t = time.perf_counter()
        try:
            text, extra = run(clip)
            error = None
        except Exception as e:
            text, extra, error = "", {}, repr(e)
        proc_s = time.perf_counter() - t
        result["segments"].append(
            {
                "index": i,
                "start_s": seg["start_s"],
                "audio_s": audio_s,
                "proc_s": proc_s,
                "rtf": proc_s / audio_s,
                "text": text,
                "error": error,
                **extra,
            }
        )
        print(f"[{args.name}] {i + 1}/{len(clips)} {audio_s:.1f}s -> {proc_s:.2f}s {text}", flush=True)
        out_file.write_text(json.dumps(result, ensure_ascii=False, indent=2))

    def record_memory(suffix=""):
        result[f"peak_mlx_gb{suffix}"] = mx.get_peak_memory() / 1e9
        footprint = peak_footprint_bytes()
        result[f"peak_footprint_gb{suffix}"] = footprint / 1e9 if footprint else None

    record_memory()

    if stream and not args.no_streaming:
        stream(clips[0])
        for seg, clip, row in zip(segments, clips, result["segments"]):
            s = stream(clip)
            onset = (seg["speech_start_sample"] - seg["start_sample"]) / SR
            if s["first_partial_s"] is not None:
                s["first_partial_after_onset_s"] = s["first_partial_s"] - onset
            row["streaming"] = s
            print(
                f"[{args.name} stream] first={s['first_partial_s']} final=+{s['finalize_s']:.2f}s {s['text']}",
                flush=True,
            )
            out_file.write_text(json.dumps(result, ensure_ascii=False, indent=2))
        result.update(stream_info)
        record_memory("_incl_streaming")

    out_file.write_text(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
