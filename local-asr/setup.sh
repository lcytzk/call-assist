#!/bin/sh
# Once, with network: the Python environment and the model for 本地 Qwen3-ASR, into data/local-asr/ (about 3 GB).
set -e
APP="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$APP/data/local-asr"
MODEL=mlx-community/Qwen3-ASR-1.7B-8bit
REVISION=a8379a2e2f9e313c9292cdf1af4055ab56d50d55
NAME=models--mlx-community--Qwen3-ASR-1.7B-8bit
command -v uv >/dev/null || { echo "需要 uv：brew install uv"; exit 1; }
mkdir -p "$DIR/hf/hub"
[ -x "$DIR/venv/bin/python" ] || uv venv -p 3.12 "$DIR/venv"
VIRTUAL_ENV="$DIR/venv" uv pip install -r "$APP/local-asr/requirements.txt"
# a copy the benchmark already downloaded is cloned (no extra disk space on APFS)
if [ ! -e "$DIR/hf/hub/$NAME" ] && [ -d "$APP/bench-local/data/hf/hub/$NAME" ]; then
  cp -cR "$APP/bench-local/data/hf/hub/$NAME" "$DIR/hf/hub/"
fi
HF_HOME="$DIR/hf" HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=30 "$DIR/venv/bin/python" -c \
  "from huggingface_hub import snapshot_download; snapshot_download('$MODEL', revision='$REVISION')"
echo "装好了：$DIR"
