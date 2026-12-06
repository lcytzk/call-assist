---
id: CA-21
title: 手机通话用 Mac 麦克风说话（送进通话，可随时静音）
status: In Progress
assignee: []
created_date: '2026-12-06 02:29'
labels: []
dependencies: []
type: feature
ordinal: 21000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
手机模式下把 Mac 当耳机：Mac 麦克风实时注入手机通话（复用代我说的注入通道），顶栏一个麦克风按钮随时静音；静音时用代我说。第一步，默认关。第二步（以后）：代说播放时自动静音等。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 开关「Mac 麦克风送进通话」默认关，关时行为与现在一致
- [ ] #2 开时通话注入空闲包换成麦克风声音；代说语音播放时只送语音
- [ ] #3 顶栏麦克风按钮随时静音/恢复，录音中也能切；显示是否已接入通话
- [ ] #4 未静音时麦克风的句子不触发代我说翻译
- [ ] #5 测试通过，真机通话由用户验证延迟/回声/手机麦克风
<!-- AC:END -->
