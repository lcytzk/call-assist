#!/bin/sh
# Once, with network: AivisSpeech Engine and the voice 猩々博士 into data/local-tts/ (about 1.8 GB).
# The engine keeps its models and caches under $HOME, so it runs with HOME=data/local-tts/home and never touches the real one.
set -e
APP="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$APP/data/local-tts"
BENCH="$APP/bench-local/data/tts/aivis/macOS-arm64"
VOICE_UUID=70a875a9-feae-41e6-a586-8cf9e47c6c0b
DATA="$DIR/home/Library/Application Support/AivisSpeech-Engine"
SHARED="$HOME/Library/Application Support/AivisSpeech-Engine"
ENGINE_URL="https://github.com/Aivis-Project/AivisSpeech-Engine/releases/latest/download/AivisSpeech-Engine-macOS-arm64.zip"
[ "$(uname -s)-$(uname -m)" = "Darwin-arm64" ] || { echo "只支持 Apple Silicon 的 macOS"; exit 1; }
mkdir -p "$DIR" "$DATA/Models"
if [ ! -x "$DIR/engine/run" ]; then
  # a copy the benchmark already downloaded is cloned (no extra disk space on APFS)
  if [ -x "$BENCH/run" ]; then
    cp -cR "$BENCH" "$DIR/engine"
  else
    curl -fL "$ENGINE_URL" -o "$DIR/engine.zip"
    unzip -q "$DIR/engine.zip" -d "$DIR/engine-unzipped"
    mv "$DIR/engine-unzipped"/*/ "$DIR/engine" 2>/dev/null || mv "$DIR/engine-unzipped" "$DIR/engine"
    rm -rf "$DIR/engine.zip" "$DIR/engine-unzipped"
  fi
fi
if [ ! -e "$DATA/BertModelCaches" ] && [ -d "$SHARED/BertModelCaches" ]; then
  cp -cR "$SHARED/BertModelCaches" "$DATA/"
fi
# the engine will not start before its default models are installed, so any the benchmark already has are cloned
for model in "$SHARED"/Models/*.aivmx; do
  [ -e "$model" ] && [ ! -e "$DATA/Models/$(basename "$model")" ] && cp -c "$model" "$DATA/Models/"
done
if [ ! -e "$DATA/Models/$VOICE_UUID.aivmx" ]; then
  curl -fL "https://api.aivis-project.com/v1/aivm-models/$VOICE_UUID/download?model_type=AIVMX" -o "$DATA/Models/$VOICE_UUID.aivmx"
fi
# a first start downloads whatever is still missing (the default models, the BERT cache) while the network is there
PORT=10199
HOME="$DIR/home" "$DIR/engine/run" --host 127.0.0.1 --port $PORT --disable_sentry >"$DIR/setup.log" 2>&1 &
ENGINE=$!
trap 'kill $ENGINE 2>/dev/null' EXIT
for _ in $(seq 900); do
  curl -sf "http://127.0.0.1:$PORT/version" >/dev/null && break
  kill -0 $ENGINE 2>/dev/null || { cat "$DIR/setup.log"; exit 1; }
  sleep 1
done
curl -sf "http://127.0.0.1:$PORT/speakers" | grep -q "猩々博士" || { echo "引擎里没有猩々博士"; exit 1; }
echo "装好了：$DIR"
