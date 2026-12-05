---
id: CA-18
title: 防串音：手机外放的对方声音被 Mac 麦克风当成「我」
status: To Do
assignee: []
created_date: '2026-12-05 13:33'
labels:
  - feature
dependencies: []
ordinal: 18000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
通话时手机外放对方的声音，Mac 麦克风（我的一路）也会录到，被识别成「我说的话」；代我说日语模式下还会被当成我要说的中文。已有对方的干净声音（scrcpy 采集）和对方一路的说话检测，可作参考。做成开关面板里的开关：① 对方说话时（含约 300 ms 拖尾）不把我的麦克风送去识别（半双工门控）；② 我这路的识别结果若与几秒内对方的句子高度相似则丢弃（文本去重）。真正的回声消除（参考信号 AEC）以后再看。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 开关面板「我的识别」组里有两个开关：对方说话时屏蔽我的麦克风、丢弃和对方重复的句子
- [ ] #2 打开后，用手机外放播放对方声音时，我的一路不再出现对方的话（用录音回放或测试信号验证）
- [ ] #3 两人同时说话时的取舍写进 DESIGN.md
- [ ] #4 默认值与理由写进 SPEC.md；测试、verify_launch 通过；已提交
<!-- AC:END -->
