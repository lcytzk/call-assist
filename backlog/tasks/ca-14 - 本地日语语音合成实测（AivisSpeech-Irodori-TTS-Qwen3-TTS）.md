---
id: CA-14
title: 本地日语语音合成实测（AivisSpeech / Irodori-TTS / Qwen3-TTS）
status: Done
assignee: []
created_date: '2026-12-05 11:40'
updated_date: '2026-12-05 12:29'
labels:
  - research
  - tts
dependencies: []
ordinal: 14000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
为「我说中文 → 翻成日语 → 生成日语语音」选 TTS。诉求：自然、不假；本地免费；打电话用要快。调研筛出 3 个在这台 M2 Pro 16GB 上实测：AivisSpeech、Irodori-TTS 600M（MLX/MPS）、Qwen3-TTS 0.6B（MLX，余力测 1.7B）。研究用，放 bench-local/tts，不接进 app。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 同一组电话常用句（含数字、时间、人名、敬语）每个模型各生成 wav，存进 bench-local/data/tts/<模型>/
- [x] #2 记录每句首次出声/合成耗时、音频时长、峰值内存、冷启动时间
- [x] #3 生成过程中不在本机外放声音
- [x] #4 输出 summary.md 对比表，失败或明显太慢的直接剔除并注明原因
- [x] #5 脚本可重跑，已提交 git（数据不入库）
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-05 实测完成（脚本 c81a7e7，bench-local/tts）。6 个模型都跑通，没有剔除。平均每句生成时间：AivisSpeech まお/コハク 0.97–0.99s（内存 3.4GB），Irodori 600M 8bit 1.43s（9.7GB），Qwen3-TTS 0.6B 1.73s / 1.7B 1.89s（8.6–8.8GB），Kyoko 1.58s。试听页（临时页面）：https://claude.ai/artifact/DyCE7FtbLfgQCCZTXSc6c7 。等用户试听后选定。

2026-12-05 用户试听后选 AivisSpeech（嫌まお/コハク 偏动漫、不够正式）。已删除 Irodori/Qwen3 的模型和 MLX 环境（约 8.6GB），保留 AivisSpeech 引擎和试听结果。候选正式音色：女 morioki（唯一壮年女声）、まお おちつき 样式、みちのくあいり；男 阿井田 茂（Calm）、hinakoyuhara（落ち着き）、fumifumi、Shinjou Tomoharu（仅非商用）。AivisHub 搜索 API：GET https://api.aivis-project.com/v1/aivm-models/search（voice_timbres 筛选）。
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
选定 AivisSpeech + 猩々博士（雑談ボイス，AivisHub 70a875a9-feae-41e6-a586-8cf9e47c6c0b，style ノーマル）。8 句电话用语平均 0.87 s/句、最大 1.26 s，引擎约 3.4 GB 内存。对比了 AivisSpeech まお/コハク、Irodori 600M、Qwen3-TTS 0.6B/1.7B、Kyoko；用户嫌女声偏动漫，要男声。脚本 bench-local/tts（c81a7e7、f9a19b8），Irodori/Qwen 模型已删。
<!-- SECTION:FINAL_SUMMARY:END -->
