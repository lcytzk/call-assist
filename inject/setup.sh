#!/bin/sh
# Once: the scrcpy server that injects audio into the phone's microphone (scrcpy PR #6439, Cabbache/scrcpy
# forward-client-microphone @ d067ba5, server version 4.1) into data/inject/scrcpy-server.
# It cannot be downloaded: build it with server/build_without_gradle.sh from that commit (JDK 17, Android SDK platform 36 /
# build-tools 36.0.0) and put the result at data/inject/scrcpy-server, or have bench-local/data/inject/build/server/ hold it.
set -e
APP="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$APP/data/inject"
BUILT="$APP/bench-local/data/inject/build/server/scrcpy-server"
mkdir -p "$DIR"
if [ ! -f "$DIR/scrcpy-server" ]; then
  [ -f "$BUILT" ] || { echo "没有注入服务端：按本脚本开头的说明编译，放到 $DIR/scrcpy-server"; exit 1; }
  cp -c "$BUILT" "$DIR/scrcpy-server"
fi
echo "scrcpy PR #6439 d067ba5 (server 4.1)" > "$DIR/scrcpy-server.source"
echo "装好了：$DIR/scrcpy-server"
