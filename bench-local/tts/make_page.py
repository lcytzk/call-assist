"""Builds data/tts/results/index.html (+ 64 kbps m4a next to each wav) from the metrics.json of every model."""
import html
import json
import subprocess

import common

RES = common.RESULTS


def m4a(wav):
    out = wav.with_suffix(".m4a")
    if not out.exists():
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "aac", "-b:a", "64k", str(out)], check=True)
    return out


def main():
    models = {}
    summary = []
    for mf in sorted(RES.glob("*/metrics.json")):
        d = json.loads(mf.read_text())
        models[mf.parent.name] = {(r["id"], r["variant"]): r for r in d["rows"]}
        ok = [r for r in d["rows"] if "error" not in r]
        walls = [r["wall_s"] for r in ok]
        mem = d.get("peak_footprint_mb")
        summary.append((mf.parent.name, f"{mem / 1000:.2f} GB" if mem else "-", f"{d['cold_start_s'] + d.get('first_call_s', 0):.1f}",
                        f"{sum(walls) / len(walls):.2f}" if walls else "-", f"{max(walls):.2f}" if walls else "-",
                        f"{sum(r['rtf'] for r in ok) / len(ok):.2f}" if ok else "-"))
    out = ['<!doctype html><html lang="ja"><meta charset="utf-8"><title>TTS 对比</title>',
           "<style>body{font:15px/1.5 -apple-system,sans-serif;max-width:980px;margin:24px auto;padding:0 16px;color:#222}"
           "h2{margin:32px 0 4px;font-size:18px}.zh{color:#666;margin:0 0 8px}table{border-collapse:collapse;width:100%}"
           "td{border-top:1px solid #ddd;padding:6px 8px;vertical-align:middle}td.m{width:210px;font-weight:600}"
           "th{text-align:left;padding:6px 8px}td.t{width:150px;color:#555;font-size:13px}audio{height:32px;width:100%}small{color:#888}</style>",
           "<h1>日语语音合成对比</h1>"]
    out.append("<table><tr><th>模型<th>内存峰值<th>冷启动 (s)<th>平均生成时间 (s)<th>最长生成时间 (s)<th>实时率</tr>")
    out += [f"<tr><td class=m>{html.escape(n)}" + "".join(f"<td>{c}" for c in rest) + "</tr>" for n, *rest in summary]
    out.append("</table><p><small>实时率 = 生成时间 / 音频时长，越小越快；平均值含汉字与假名两种输入。</small></p>")
    for s in common.SENTENCES:
        out.append(f"<h2>{s['id']}. {html.escape(s['text'])}</h2><p class=zh>{html.escape(s['zh'])}</p><table>")
        for name, rows in models.items():
            for suffix, field in common.variants():
                r = rows.get((s["id"], field))
                wav = RES / name / f"{s['id']}{suffix}.wav"
                if not r or "error" in r or not wav.exists():
                    continue
                label = name + (" (假名输入)" if suffix else "")
                tm = f"生成 {r['wall_s']:.2f}s<br>音频时长 {r['audio_s']:.2f}s<br>实时率 {r['rtf']:.2f}"
                out.append(f"<tr><td class=m>{html.escape(label)}</td><td class=t>{tm}</td>"
                           f"<td><audio controls preload=none src=\"{html.escape(name)}/{m4a(wav).name.replace('.m4a', '')}.m4a\"></audio></td></tr>")
        out.append("</table>")
    (RES / "index.html").write_text("\n".join(out))


main()
