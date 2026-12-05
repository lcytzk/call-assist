# Local offline Japanese ASR benchmark

Research only; not part of the app. Needs Apple Silicon, `uv`, `ffmpeg`, about 10 GB of disk.

```sh
./run.sh setup      # venv and models into data/ (needs network, once)
./run.sh path/to/podcast.mp3 --start 600 --duration 300
```

Options: `--duration 0` (to the end), `--language ja|auto`, `--models ...`, `--no-streaming`,
`--min-silence 0.5`, `--max-segment 20`, `--name run-name`. Runs are offline (`HF_HUB_OFFLINE=1`).

Output in `data/results/<run>/`: `summary.md`, `transcripts.md` (one row per segment), a JSON and
log per model, the 16 kHz `audio.wav` and `segments.json`.

- Audio is cut once at pauses (Silero VAD); every model gets the same segments.
- Each model runs alone in its own process, warmed up before timing.
- Utterance latency is the time to transcribe a finished segment.
- Streaming feeds each segment at real-time pace (Voxtral; Qwen3-ASR through `mlx-qwen3-asr`).
- Peak footprint is the process's macOS `phys_footprint`, which includes Metal memory.
- There is no reference transcript, so no error rate is computed.

Model repos and pinned revisions are in `models.py`.

## Cloud comparison (uploads audio, paid)

For a finished local run, using the keys in the app's `.env.local`:

```sh
T=../apps/api/node_modules/.bin/tsx
$T cloud.mts data/results/<run>                            # the app's ElevenLabs adapter (the Alibaba adapters were removed, CA-17)
$T cloud_audio31.mts data/results/<run>                     # qwen-audio-3.1-asr-flash-streaming, standalone; needs DASHSCOPE_API_KEY in .env.local by hand
data/venv/bin/python cloud_report.py data/results/<run>     # transcripts-cloud.md
```

Results are kept in `<run>/cloud/`; a file that exists is never uploaded again.

`qwen_tune.py <mlxaudio|mlxq3> <8bit|4bit>` compares Qwen3-ASR configurations over the segments of the two podcast runs (see DESIGN.md, 本地识别).

## Cleanup (2026-12-04)

Local Qwen3-ASR-1.7B 8bit was chosen and is part of the app, with its own model and environment in
`data/local-asr/` (`local-asr/setup.sh`); nothing in the app depends on this directory.

Removed from `data/`: the models for Whisper large-v3-turbo, Voxtral Mini 4B Realtime 4bit,
SenseVoiceSmall, Qwen3-ASR 4bit and the benchmark's copy of Qwen3-ASR 8bit; `dropped/` and
`results/kyoko-partial/`. Kept: the audio, the other results, logs and `venv`.
To rerun a comparison, `./run.sh setup` downloads the models again.
