#!/bin/sh
# Once, with network: the Python environment and the model for 本地翻译 (PLaMo 3 Translate 2B), into data/local-mt/ (about 3 GB).
# The model is under the PLaMo Community License.
set -e
APP="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$APP/data/local-mt"
MODEL=pfnet/plamo-3-translate-2b-MLX-4bit
REVISION=b37bcfc26711a619f4e58abafc77262a8425483c
NAME=models--pfnet--plamo-3-translate-2b-MLX-4bit
command -v uv >/dev/null || { echo "需要 uv：brew install uv"; exit 1; }
mkdir -p "$DIR/hf/hub"
[ -x "$DIR/venv/bin/python" ] || uv venv -p 3.12 "$DIR/venv"
VIRTUAL_ENV="$DIR/venv" uv pip install -r "$APP/local-mt/requirements.txt"
# a copy the benchmark already downloaded is cloned (no extra disk space on APFS)
if [ ! -e "$DIR/hf/hub/$NAME" ] && [ -d "$APP/bench-local/data/hf/hub/$NAME" ]; then
  cp -cR "$APP/bench-local/data/hf/hub/$NAME" "$DIR/hf/hub/"
fi
HF_HOME="$DIR/hf" HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=30 "$DIR/venv/bin/python" -c \
  "from huggingface_hub import snapshot_download; snapshot_download('$MODEL', revision='$REVISION', ignore_patterns=['figures/*'])"
echo "装好了：$DIR"
