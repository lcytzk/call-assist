"""Writes data/tts/results/summary.md from metrics.json (+ asr_check.json when present)."""
import json

import common

asr_path = common.DATA / "asr_check.json"
asr = json.loads(asr_path.read_text()) if asr_path.exists() else {}
models = {p.parent.name: json.loads(p.read_text()) for p in sorted(common.RESULTS.glob("*/metrics.json"))}

L = ["# 日语 TTS 基准", "", "冷启动 = 进程启动到可合成(含首次调用)；峰值内存 = 进程 phys_footprint 生命周期峰值(MLX 缓存会推高；AivisSpeech 两个声音共用一个引擎进程)。", "",
     "| 模型 | 冷启动 s | 峰值内存 GB | 平均耗时 s | 最长 s | 平均 RTF | 失败 | ASR 回听平均相似度(汉字/假名) |", "|---|---|---|---|---|---|---|---|"]


def sim(name, variant):
    v = [asr[k]["similarity"] for k in asr if k.startswith(name + "/") and k.endswith("-kana") == (variant == "kana")]
    return f"{sum(v) / len(v):.2f}" if v else "-"


for n, d in models.items():
    ok = [r for r in d["rows"] if "error" not in r]
    w = [r["wall_s"] for r in ok]
    L.append(f"| {n} | {d['cold_start_s'] + d.get('first_call_s', 0):.1f} | {d['peak_footprint_mb'] / 1000:.1f} | {sum(w) / len(w):.2f} | {max(w):.2f} | "
             f"{sum(r['rtf'] for r in ok) / len(ok):.2f} | {len(d['rows']) - len(ok)} | {sim(n, 'text')} / {sim(n, 'kana')} |")
L += ["", "## 逐句", "", "格式：耗时 s / 音频 s / RTF；括号内为 ASR 相似度。", "", "| 句 | 输入 | " + " | ".join(models) + " |", "|---|---|" + "---|" * len(models)]
for s in common.SENTENCES:
    for suffix, field in common.variants():
        cells = []
        for n, d in models.items():
            r = next((x for x in d["rows"] if x["id"] == s["id"] and x["variant"] == field), None)
            if not r or "error" in r:
                cells.append("失败")
                continue
            a = asr.get(f"{n}/{s['id']}{suffix}")
            cells.append(f"{r['wall_s']:.2f} / {r['audio_s']:.2f} / {r['rtf']:.2f}" + (f" ({a['similarity']})" if a else ""))
        L.append(f"| {s['id']}{suffix} | {s[field]} | " + " | ".join(cells) + " |")
(common.RESULTS / "summary.md").write_text("\n".join(L) + "\n")
with open(common.RESULTS / "summary.md", "a") as f:
    f.write("""
## 备注

- 回听用 mlx-whisper large-v3-turbo，相似度只做粗筛：数字被写成阿拉伯数字（句 02、03）会拉低分数，不算误读。
- 汉字输入全部读对；Irodori 的汉字读音在这 8 句上没有出错（句 02 假名版把「はつか」读成「は塚」式，回听为「12月は塚の」，是假名输入反而出错的唯一例子）。
- Kyoko 假名版句 05 回听为「中止や状」，读错；其余句正常。
- Qwen3-TTS 0.6B 句 03 把「梁（リョウ）」读成「りょうりょう」（汉字读一遍、括号读一遍）；1.7B 回听正常。
- 没有发现截断、幻觉长尾或错语种；Qwen3-TTS 的音频时长普遍比其他模型长（语速慢，句尾留白多），所以它的 RTF 看起来比耗时占比更低。
- 峰值内存：Irodori / Qwen3 约 9-12 GB 是 MLX 缓存累积的生命周期峰值，16 GB 机器上同时开别的大程序会吃紧，实际模型权重只有 1-3 GB；say 的内存不适用（子进程，列为 0）。
- 冷启动不含下载。AivisSpeech 首次运行引擎会初始化约 110 s（首次一次性，已缓存后 6 s）。
- AivisSpeech 引擎自己的数据放在其默认用户目录，不在 data/tts 下。
- 未丢弃任何模型：所有模型的 RTF 都 < 0.5。
""")
