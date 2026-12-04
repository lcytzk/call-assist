#!/bin/sh
# usage: run.sh setup | alone | concurrent | report
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
BENCH="$HERE/.."
VENV="$BENCH/data/venv-mt"
export HF_HOME="$BENCH/data/hf" HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=30 PYTHONDONTWRITEBYTECODE=1
REPO=pfnet/plamo-3-translate-2b-MLX-4bit
REVISION=b37bcfc26711a619f4e58abafc77262a8425483c
case "$1" in
  setup)
    [ -x "$VENV/bin/python" ] || uv venv -p 3.12 "$VENV"
    VIRTUAL_ENV="$VENV" uv pip install -r "$HERE/requirements.txt"
    "$VENV/bin/python" -c "from huggingface_hub import snapshot_download as d; d('$REPO', revision='$REVISION')" ;;
  alone) HF_HUB_OFFLINE=1 exec "$VENV/bin/python" "$HERE/run_mt.py" alone ;;
  concurrent) HF_HUB_OFFLINE=1 exec "$VENV/bin/python" "$HERE/run_mt.py" concurrent ;;
  report) exec "$VENV/bin/python" "$HERE/report.py" ;;
esac
