# Local Japanese TTS benchmark

Research only; not part of the app. Needs Apple Silicon, `uv`, `ffmpeg`, `gh`, `7zz`, about 10 GB of disk. Never plays audio, only writes files.

```sh
./run.sh setup     # venvs, AivisSpeech Engine 1.3.1 and the MLX weights into ../data/tts (once, network)
./run.sh all       # aivis, say (Kyoko), irodori, qwen, then page
./run.sh page      # index.html + 64 kbps m4a next to each wav, for listening
```

Single steps: `aivis`, `say`, `irodori`, `qwen`. Sentences (kanji text, kana reading, Chinese gloss) are in `sentences.json`.
`asr_check.py` (run with `data/tts/venv-mlx`) transcribes the wavs back with mlx-whisper; `make_summary.py` writes `summary.md`.

Output in `data/tts/results/`: `<model>/<nn>.wav` and `<nn>-kana.wav`, `metrics.json` per model, `summary.md`, `index.html`.
Each model runs alone in its own process and is warmed up before timing.
