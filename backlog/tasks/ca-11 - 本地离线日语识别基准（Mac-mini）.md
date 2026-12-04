---
id: CA-11
title: 本地离线日语识别基准（Mac mini）
status: In Progress
assignee: []
created_date: '2026-12-04 08:35'
updated_date: '2026-12-04 09:39'
labels: []
dependencies: []
ordinal: 11000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
在 bench-local/ 里对比 Qwen3-ASR-1.7B、Whisper large-v3-turbo、Voxtral Mini 4B Realtime、SenseVoice Small 的本地日语识别：同一套按停顿切的句子，记录耗时、RTF、内存和文字稿。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 四个模型在 say 生成的日语测试文件上端到端跑通
- [x] #2 结果含逐句对照表和 p50/p90、RTF、内存、加载时间
- [ ] #3 在播客上跑过并由主代理评过文字稿
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
研究用基准在 bench-local/（venv、模型、音频、结果在 bench-local/data/，git 忽略）。已跑 kyoko 测试和播客两个 5 分钟窗口（results/podcast-0600、podcast-2400），含 Voxtral 与 Qwen3-ASR 的实时流式。文字稿准确度待评。
<!-- SECTION:NOTES:END -->
