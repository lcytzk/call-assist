---
id: CA-8
title: DeepSeek 回复实测
status: To Do
assignee: []
created_date: '2026-12-01 15:30'
labels: []
dependencies:
  - CA-4
ordinal: 8000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
填好 `DEEPSEEK_API_KEY` 后运行 `pnpm --filter api reply-bench`，看 p50 / p95 延迟和回复质量（是否简单、是否遵守主题、「包间?」「晚10分」「2人 7点」这类简略输入补全得对不对）。再用同一批输入对比 OS 的 Claude（OS 开启大模型调用后）。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 DeepSeek 的 p50 / p95 记录下来，目标 p50 在 2 秒内
- [ ] #2 回复符合难度（≤ 2 句、每句约 20 假名）、不编造主题里没有的信息
- [ ] #3 决定默认用哪个模型
<!-- AC:END -->
