---
id: CA-19
title: 本地识别与本地翻译排队（不同时占 GPU，开关，默认关）
status: In Progress
assignee: []
created_date: '2026-12-06 01:38'
updated_date: '2026-12-06 01:41'
labels: []
dependencies: []
type: enhancement
ordinal: 19000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
2026-12-06 实测：单独翻译 0.2–1 s，通话中 2–3 s；推断是本地 Qwen 识别和 PLaMo 翻译同时抢 GPU。加开关让两者共用一把锁，一次只跑一个，翻译优先（已识别的句子先译完再识别下一句）。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 开关面板有「识别和翻译排队」开关，默认关；关时行为与现在完全一致（有测试守着）
- [x] #2 开时本地识别与本地翻译任一时刻最多一个在跑；锁空出来时等着的翻译先于识别
- [x] #3 录音中开关灰掉，随 begin 配置生效；只在识别=本地 Qwen 且翻译=本地 PLaMo 时可用
- [x] #4 单元测试通过，verify_launch 通过，DESIGN.md 写明
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
已上线（1bcaab1 / 0c1a767）。效果待用户真实通话对比：开关开/关各一通，看「定稿 / 翻译」耗时。开头两句 10–14 s 的原因未查清，待离线回放实测。
<!-- SECTION:NOTES:END -->
