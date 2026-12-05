"""macOS `say -v Kyoko` baseline; writes files only, never plays."""
import subprocess
import time

import common


def synth(text, path):
    aiff = path.with_suffix(".aiff")
    subprocess.run(["say", "-v", "Kyoko", "-o", str(aiff), text], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(aiff), "-ar", "22050", str(path)], check=True)
    aiff.unlink()


common.run_bench("say-kyoko", synth, 0.0)
