#!/bin/sh
# Once (and after changing the Swift): build the Core Audio helper into data/mac-tap/mac-tap.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HERE/../data/mac-tap"
cd "$HERE"
swift build -c release
mkdir -p "$DEST"
cp "$(swift build -c release --show-bin-path)/mac-tap" "$DEST/mac-tap"
codesign --force --sign - --identifier local.call-assist.mac-tap "$DEST/mac-tap"
echo "装好了：$DEST/mac-tap"
