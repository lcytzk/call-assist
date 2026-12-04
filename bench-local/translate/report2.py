"""Side-by-side tables and the latency/memory summary for round2.py."""

import json
import re

from report import cell, pct, stats
from round2 import CONDITIONS, MODELS, OUT


def flagged(row):
    result = row["result"]
    text = result["text"]
    return bool(
        "<|" in text
        or result["finish"] != "stop"
        or (row["set"] != "C" and re.search(r"[ぁ-ヿ]", text.replace("・", "")))
        or re.search(r"(.{4,}?)\1{2,}", text)
    )


def tables(runs, condition):
    models = [m for m in MODELS if (m, condition, "uncached", "alone") in runs]
    if not models:
        return
    columns = [{r["id"]: r["result"]["text"] for r in runs[m, condition, "uncached", "alone"]["rows"]} for m in models]
    rows = runs[models[0], condition, "uncached", "alone"]["rows"]
    reference = json.loads((OUT / "reference.json").read_text())
    for name, sets in (("dialogues", "ABC"), ("real", "R")):
        selected = [r for r in rows if r["set"] in sets]
        if not selected:
            continue
        extra = ["DeepSeek (reference, from the session)"] if name == "real" else []
        heads = ["id", "source", *extra, *models]
        lines = [f"# {name}, condition {condition}", "", "| " + " | ".join(heads) + " |", "|---" * len(heads) + "|"]
        for row in selected:
            who = f"[{row['who']}] " if row["who"] else ""
            values = [row["id"], who + row["source"]]
            if extra:
                values.append(reference.get(row["id"], ""))
            values += [c.get(row["id"], "") for c in columns]
            lines.append("| " + " | ".join(cell(v) for v in values) + " |")
        (OUT / f"{name}-{condition}.md").write_text("\n".join(lines) + "\n")


def headline(runs, condition="h8c"):
    """What a live call would run: history in blocks, with the KV cache, so cached outputs are shown."""
    models = [m for m in MODELS if (m, condition, "cached", "alone") in runs]
    if not models:
        return
    columns = [{r["id"]: r["result"]["text"] for r in runs[m, condition, "cached", "alone"]["rows"]} for m in models]
    rows = runs[models[0], condition, "cached", "alone"]["rows"]
    reference = json.loads((OUT / "reference.json").read_text())
    for name, sets in (("dialogues", "ABC"), ("real", "R")):
        extra = ["DeepSeek (reference, from the session)"] if name == "real" else []
        heads = ["id", "source", *extra, *models]
        lines = [f"# {name}, {condition} cached", "", "| " + " | ".join(heads) + " |", "|---" * len(heads) + "|"]
        for row in rows:
            if row["set"] not in sets:
                continue
            values = [row["id"], row["source"]] + ([reference.get(row["id"], "")] if extra else [])
            lines.append("| " + " | ".join(cell(v) for v in values + [c.get(row["id"], "") for c in columns]) + " |")
        (OUT / f"compare-{name}-{condition}-cached.md").write_text("\n".join(lines) + "\n")


def summary(runs):
    lines = [
        "# Latency and memory (seconds, p50 / p90 / max)", "",
        "ja->zh = podcast, written dialogues and the real conversation in sequence; zh->ja = the 10 replies.",
        "`window full` = only the ja->zh lines where older history has been dropped (h2, h8) "
        "or the history holds at least 8 pairs (h8c).",
        "`differs` = cached outputs that are not identical to the uncached output for the same prompt.", "",
        "| mode | model | cond | cache | n | total | first token | window full: n, total p50/p90 | zh->ja total "
        "| prompt tok p50/max | reused tok p50 | rebuilds | differs | flagged |",
        "|---" * 14 + "|",
    ]
    order = list(MODELS), list(CONDITIONS), ["uncached", "cached"]
    for key in sorted(runs, key=lambda k: (k[3], order[0].index(k[0]), order[1].index(k[1]), order[2].index(k[2]))):
        model, condition, cache, mode = key
        run = runs[key]
        forward = [r for r in run["rows"] if r["set"] != "C"]
        back = [r["result"]["total_s"] for r in run["rows"] if r["set"] == "C"]
        values = [r["result"] for r in forward]
        pairs = CONDITIONS[condition]
        full = [r["result"]["total_s"] for r in forward
                if pairs and (r["history"] >= pairs)]
        differs = ""
        if cache == "cached":
            base = {r["id"]: r["result"]["text"] for r in runs[model, condition, "uncached", mode]["rows"]}
            changed = [r["id"] for r in run["rows"] if r["result"]["text"] != base[r["id"]]]
            differs = f"{len(changed)}/{len(run['rows'])}"
        lines.append(
            f"| {mode} | {model} | {condition} | {cache} | {len(forward)} | {stats([v['total_s'] for v in values])} "
            f"| {stats([v['ttft_s'] for v in values])} "
            f"| {f'{len(full)}, {pct(full, .5):.2f}/{pct(full, .9):.2f}' if full else ''} | {stats(back)} "
            f"| {pct([v['prompt_tokens'] for v in values], .5):.0f}/{max(v['prompt_tokens'] for v in values)} "
            f"| {pct([v['reused_tokens'] for v in values], .5):.0f} | {sum(r['result']['rebuilt'] for r in run['rows'])} "
            f"| {differs} | {sum(map(flagged, run['rows']))} |"
        )
    lines += ["", "## Load time and peak memory", "",
              "| mode | model | load s min/max | peak MLX GB | peak process footprint GB |", "|---|---|---|---|---|"]
    for mode in ("alone", "concurrent"):
        for model in MODELS:
            group = [r for k, r in runs.items() if k[0] == model and k[3] == mode]
            if group:
                loads = [r["load_s"] for r in group]
                mlx = [r["peak_mlx_gb"] for r in group if r["peak_mlx_gb"]]
                lines.append(f"| {mode} | {model} | {min(loads):.2f} / {max(loads):.2f} "
                             f"| {f'{max(mlx):.2f}' if mlx else '-'} "
                             f"| {max(r['peak_footprint_gb'] or 0 for r in group):.2f} |")
    concurrent = [(k, r) for k, r in runs.items() if k[3] == "concurrent"]
    if concurrent:
        lines += ["", "## ASR while translating (seconds per segment)", "",
                  "| translator | cond | cache | ASR alone, translator loaded | ASR during translation | RTF p50 | error |",
                  "|---|---|---|---|---|---|---|"]
        for (model, condition, cache, _), run in concurrent:
            busy = run["asr_concurrent"]
            lines.append(f"| {model} | {condition} | {cache} | {stats([i['proc_s'] for i in run['asr_alone']])} "
                         f"| {stats([i['proc_s'] for i in busy])} "
                         f"| {pct([i['proc_s'] / i['audio_s'] for i in busy], .5):.3f} | {run['asr_error']} |")
    lines += ["", "## Memory state after each model's last run", ""]
    last = {(k[0], k[3]): r["memory_after"] for k, r in runs.items()}
    lines += [f"- {model} ({mode}): {state}" for (model, mode), state in last.items()]
    (OUT / "summary.md").write_text("\n".join(lines) + "\n")


def examples(runs):
    seen, lines = set(), ["# Example prompts actually sent (written inputs only)", ""]
    for (model, condition, _, _), run in runs.items():
        family = MODELS[model]["family"]
        for key, prompt in run["examples"].items():
            if (family, key) not in seen:
                seen.add((family, key))
                lines += [f"{family}: {key}", "```", prompt, "```"]
    (OUT / "prompts.md").write_text("\n".join(lines) + "\n")


def main():
    runs = {}
    for path in sorted((OUT / "runs").glob("*.json")):
        run = json.loads(path.read_text())
        runs[run["model"], run["condition"], run["cache"], run["mode"]] = run
    for condition in CONDITIONS:
        tables(runs, condition)
    headline(runs)
    summary(runs)
    examples(runs)


if __name__ == "__main__":
    main()
