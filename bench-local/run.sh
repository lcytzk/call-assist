#!/bin/sh
# usage: run.sh setup | run.sh <audio> [bench.py options]
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
export HF_HOME="$HERE/data/hf"
# the Xet transfer stalled here; plain HTTP with a timeout and retries does not
export HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=30
PY="$HERE/data/venv/bin/python"
if [ "$1" = setup ]; then
  [ -x "$PY" ] || uv venv -p 3.12 "$HERE/data/venv"
  VIRTUAL_ENV="$HERE/data/venv" uv pip install -r "$HERE/requirements.txt"
  for attempt in 1 2 3 4 5; do "$PY" "$HERE/download.py" && exit 0; done
  exit 1
fi
HF_HUB_OFFLINE=1 exec "$PY" "$HERE/bench.py" "$@"
