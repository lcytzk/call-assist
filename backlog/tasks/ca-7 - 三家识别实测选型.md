---
id: CA-7
title: 三家识别实测选型
status: To Do
assignee: []
created_date: '2026-12-01 15:30'
labels: []
dependencies:
  - CA-3
ordinal: 7000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
把 `ELEVENLABS_API_KEY`、`DASHSCOPE_API_KEY`（新加坡）、`SONIOX_API_KEY` 写进应用目录的 `.env.local` 之后，用 `pnpm --filter api bench -- <wav>`（先用 stt-bench 测试集里的电话带宽日语，再用真实通话录音 `--session <id>`）在同一段音频上比较：出字延迟、定稿延迟、CER 与假名 CER、重连与错误。准确率和实时性同等重要，价格其次。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 三家都配置好 key，bench 跑通且没有未解释的错误
- [ ] #2 表格与 JSON 结果存档，写出选哪家（以及是否保留第二家作备选）
- [ ] #3 Soniox 翻译（默认关）是否值得开
- [ ] #4 真实通话里试一次：先开始再拨号，转写时间对得上录音
<!-- AC:END -->
