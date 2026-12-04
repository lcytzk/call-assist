"""Turns the run JSON files into the side-by-side table and the latency summary."""

import json
import re
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "translate"


def pct(values, q):
    values = sorted(values)
    position = (len(values) - 1) * q
    low = int(position)
    high = min(low + 1, len(values) - 1)
    return values[low] + (values[high] - values[low]) * (position - low)


def stats(values):
    return f"{pct(values, .5):.2f} / {pct(values, .9):.2f} / {max(values):.2f}"


def cell(text):
    return text.replace("|", "\\|").replace("\n", "<br>")


def flags(row, key):
    text = row[key]["text"]
    found = []
    if "<|" in text:
        found.append("tag")
    if row[key]["finish"] != "stop":
        found.append(row[key]["finish"])
    if row["set"] != "C" and re.search(r"[\u3041-\u30ff]", text.replace("・", "")):
        found.append("kana")
    if re.search(r"(.{4,}?)\1{2,}", text):
        found.append("repeat")
    return found


def main():
    runs = {m: json.loads((OUT / f"{m}.json").read_text()) for m in ("alone", "concurrent")}
    alone = runs["alone"]

    table = ["# PLaMo 3 Translate 2B MLX-4bit outputs", ""]
    current = None
    for row in alone["rows"]:
        if (row["set"], row["group"]) != current and (row["set"] != "C" or current[0] != "C"):
            current = (row["set"], row["group"])
            title = "C: zh->ja" if row["set"] == "C" else f"{row['set']}: {row['group']} (ja->zh)"
            table += ["", f"## {title}", "", "| id | source | no context | with context |", "|---|---|---|---|"]
        who = f"[{row['who']}] " if row["who"] else ""
        table.append(f"| {row['id']} | {who}{cell(row['source'])} | {cell(row['plain']['text'])} | {cell(row['context']['text'])} |")
    (OUT / "outputs.md").write_text("\n".join(table) + "\n")

    lines = ["# Latency summary (seconds, p50 / p90 / max)", "",
             "| run | set | condition | n | total | first token | prompt tok p50/max | out tok/s p50 |",
             "|---|---|---|---|---|---|---|---|"]
    for mode, run in runs.items():
        for group in ("A", "B", "C", "all"):
            for condition in ("plain", "context"):
                items = [r[condition] for r in run["rows"] if group in (r["set"], "all")]
                prompts = [i["prompt_tokens"] for i in items]
                speed = [i["output_tokens"] / (i["total_s"] - i["ttft_s"]) for i in items if i["output_tokens"] > 3]
                lines.append(f"| {mode} | {group} | {condition} | {len(items)} | {stats([i['total_s'] for i in items])} | "
                             f"{stats([i['ttft_s'] for i in items])} | {pct(prompts, .5):.0f}/{max(prompts)} | {pct(speed, .5):.0f} |")
    lines.append("")
    for mode, run in runs.items():
        lines.append(f"- {mode}: load {run['load_s']:.2f}s, warmup {run['warmup_s']:.2f}s, peak MLX {run['peak_mlx_gb']:.2f} GB, "
                     f"peak footprint {run['peak_footprint_gb']:.2f} GB, suite {run['suite_s']:.0f}s")
        for key in ("memory_before", "memory_both_loaded", "memory_after"):
            if key in run:
                lines.append(f"  - {key}: {run[key]}")
    run = runs["concurrent"]
    for key in ("asr_alone", "asr_concurrent"):
        items = run[key]
        lines.append(f"- {key} (translator loaded): n={len(items)}, per segment {stats([i['proc_s'] for i in items])}, "
                     f"RTF p50 {pct([i['proc_s'] / i['audio_s'] for i in items], .5):.3f}, worker peak {max(i['peak_gb'] for i in items)} GB")
    lines.append(f"- asr error: {run['asr_error']}")
    different = [r["id"] for r, s in zip(alone["rows"], run["rows"]) for k in ("plain", "context") if r[k]["text"] != s[k]["text"]]
    lines.append(f"- outputs differing between the two runs: {len(different)} {different}")
    lines += ["", "## Automatic flags (heuristic)", ""]
    for row in alone["rows"]:
        for condition in ("plain", "context"):
            if found := flags(row, condition):
                lines.append(f"- {row['id']} {condition}: {', '.join(found)}")
    lines += ["", "## Example prompts actually sent", ""]
    for key, prompt in alone["example_prompts"].items():
        lines += [f"{key}", "```", prompt, "```"]
    (OUT / "latency.md").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
