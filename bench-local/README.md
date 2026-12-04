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
$T cloud.mts --skip qwen-livetranslate data/results/<run>   # the app's adapters
$T cloud_audio31.mts data/results/<run>                     # qwen-audio-3.1-asr-flash-streaming
data/venv/bin/python cloud_report.py data/results/<run>     # transcripts-cloud.md
```

Results are kept in `<run>/cloud/`; a file that exists is never uploaded again.

`qwen_tune.py <mlxaudio|mlxq3> <8bit|4bit>` compares Qwen3-ASR configurations over the segments of the two podcast runs (see DESIGN.md, 本地识别).
