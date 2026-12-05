"""Builds the injection test audio: 猩々博士 voice via local AivisSpeech plus a 1 kHz tone. Never plays audio."""
import subprocess
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TTS = ROOT / "data" / "tts"
OUT = ROOT / "data" / "inject" / "audio"
BASE = "http://127.0.0.1:10111"
STYLE_ID = 5306848
TEXT = "もしもし、こちらは音声テストです。この声が聞こえましたら、聞こえますと言ってください。"
LOOP_GAP_SECONDS = 4


def post(path, data=b""):
    req = urllib.request.Request(BASE + path, data=data, method="POST", headers={"Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=120).read()


def wait_ready():
    for _ in range(120):
        try:
            urllib.request.urlopen(BASE + "/version", timeout=2)
            return
        except Exception:
            time.sleep(1)
    raise RuntimeError("AivisSpeech engine did not come up")


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    engine = subprocess.Popen(
        [str(TTS / "aivis" / "macOS-arm64" / "run"), "--host", "127.0.0.1", "--port", "10111"],
        cwd=TTS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        wait_ready()
        query = post(f"/audio_query?speaker={STYLE_ID}&text={urllib.parse.quote(TEXT)}")
        (OUT / "voice.wav").write_bytes(post(f"/synthesis?speaker={STYLE_ID}", query))
    finally:
        engine.terminate()
        engine.wait(timeout=30)
    pad = f"apad=pad_dur={LOOP_GAP_SECONDS}"
    stereo48k = ["-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le"]
    ffmpeg("-i", str(OUT / "voice.wav"), "-af", pad, *stereo48k, str(OUT / "voice_loop.wav"))
    ffmpeg("-f", "lavfi", "-i", "sine=frequency=1000:duration=5", "-af", "volume=0.5", *stereo48k, str(OUT / "tone_1k.wav"))
    ffmpeg("-i", str(OUT / "tone_1k.wav"), "-af", pad, *stereo48k, str(OUT / "tone_1k_loop.wav"))


if __name__ == "__main__":
    main()
