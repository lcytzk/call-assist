#!/usr/bin/env bash
# Injects a looping audio file into the phone microphone over USB adb (scrcpy PR #6439 build).
# Usage: inject/test.sh [voice|tone|/path/to/file.wav] [adb-serial]
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
DATA="$HERE/../data/inject"
SCRCPY="$DATA/build/app/scrcpy"
export SCRCPY_SERVER_PATH="$DATA/build/server/scrcpy-server"

choice="${1:-voice}"
case "$choice" in
  voice) file="$DATA/audio/voice_loop.wav" ;;
  tone)  file="$DATA/audio/tone_1k_loop.wav" ;;
  *)     file="$choice" ;;
esac
serial="${2:-}"
adb_args=()
scrcpy_args=()
if [ -n "$serial" ]; then adb_args=(-s "$serial"); scrcpy_args=(--serial="$serial"); fi

[ -x "$SCRCPY" ] || { echo "missing $SCRCPY, see inject/README.md"; exit 1; }
[ -f "$file" ] || { echo "missing audio file: $file"; exit 1; }

devices=$(adb devices | awk 'NR>1 && $2=="device"{print $1}')
[ -n "$devices" ] || { echo "no authorized adb device (plug in the phone, enable USB debugging, accept the prompt)"; exit 1; }
if [ -z "$serial" ] && [ "$(echo "$devices" | wc -l)" -gt 1 ]; then
  echo "several devices, pass the serial as 2nd argument:"; echo "$devices"; exit 1
fi

if [ -z "${FORCE:-}" ] && adb ${adb_args[@]+"${adb_args[@]}"} shell ps -A 2>/dev/null | grep -q app_process; then
  echo "an app_process (probably another scrcpy-server, e.g. call-assist capture) is running on the phone."
  echo "stop call-assist capture first, or rerun with FORCE=1."
  exit 1
fi

echo "injecting $file (loops by itself, ~4 s of silence between repeats); Ctrl+C to stop"
exec "$SCRCPY" ${scrcpy_args[@]+"${scrcpy_args[@]}"} --no-video --no-audio --no-control \
  --client-audio-source "file://$file" ${SCRCPY_EXTRA:-}
