"""One AivisHub voice (猩々博士) on a local AivisSpeech engine: wav + mp3 + listening page. Never plays audio."""
import html
import json
import statistics
import subprocess
import time
import urllib.parse
import urllib.request

import common

BASE = "http://127.0.0.1:10111"
STYLE_ID = 5306848
OUT = common.DATA / "results-shoujou"


def post(path):
    req = urllib.request.Request(BASE + path, data=b"", method="POST", headers={"Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=120).read()


def synth(text, path):
    q = post(f"/audio_query?speaker={STYLE_ID}&text={urllib.parse.quote(text)}")
    req = urllib.request.Request(BASE + f"/synthesis?speaker={STYLE_ID}", data=q, method="POST", headers={"Content-Type": "application/json"})
    path.write_bytes(urllib.request.urlopen(req, timeout=120).read())


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    synth(common.SENTENCES[0]["text"], OUT / "_warmup.wav")
    (OUT / "_warmup.wav").unlink()
    rows = []
    for s in common.SENTENCES:
        wav = OUT / f"{s['id']}.wav"
        t0 = time.perf_counter()
        synth(s["text"], wav)
        gen = time.perf_counter() - t0
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-b:a", "64k", str(OUT / f"{s['id']}.mp3")], check=True)
        rows.append({**s, "gen": gen, "dur": common.wav_seconds(wav)})
        print(s["id"], round(gen, 2), round(rows[-1]["dur"], 2), flush=True)
    gens = [r["gen"] for r in rows]
    (OUT / "metrics.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2))
    items = "\n".join(
        f'<section><p class="ja">{html.escape(r["text"])}</p><p class="zh">{html.escape(r["zh"])}</p>'
        f'<audio controls preload="none" src="{r["id"]}.mp3"></audio>'
        f'<p class="m">生成 {r["gen"]:.2f} 秒 / 音频 {r["dur"]:.2f} 秒</p></section>'
        for r in rows
    )
    page = f"""<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>猩々博士 试听</title>
<style>
:root {{ color-scheme: light dark; }}
body {{ font: 16px/1.6 -apple-system, "Hiragino Sans", "PingFang SC", sans-serif; max-width: 720px; margin: 0 auto; padding: 16px; }}
h1 {{ font-size: 1.3rem; margin: 0 0 4px; }}
header p {{ margin: 0; opacity: .7; }}
section {{ border-top: 1px solid rgba(128,128,128,.35); padding: 12px 0; }}
.ja {{ font-size: 1.15rem; margin: 0; }}
.zh {{ margin: 0 0 8px; opacity: .7; }}
.m {{ margin: 4px 0 0; font-size: .85rem; opacity: .7; }}
audio {{ width: 100%; }}
</style>
</head>
<body>
<header>
<h1>猩々博士（雑談ボイス）· ノーマル</h1>
<p>AivisSpeech 本地引擎，默认参数。生成耗时：平均 {statistics.mean(gens):.2f} 秒，最大 {max(gens):.2f} 秒</p>
</header>
{items}
</body>
</html>
"""
    (OUT / "index.html").write_text(page)
    print("avg", statistics.mean(gens), "max", max(gens))


main()
