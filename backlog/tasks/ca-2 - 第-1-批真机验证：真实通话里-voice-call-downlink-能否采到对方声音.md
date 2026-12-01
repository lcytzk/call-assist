---
id: CA-2
title: 第 1 批真机验证：真实通话里 voice-call-downlink 能否采到对方声音
status: To Do
assignee: []
created_date: '2026-12-01 12:55'
labels:
  - verify
dependencies: []
priority: high
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
没有手机时做的第 1 批只靠假 adb 验证了协议处理。接上真实 Android 手机，逐个来源试：android-call、android-call-both、android-media、android-media-dup，记录每个在这台机型上的结果和服务端报错原文。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 打一通真实电话，android-call 能录到对方且听不到自己（或记录为什么不行）
- [ ] #2 每个来源的结果（成功 / 报错原文）写进任务笔记
- [ ] #3 停止后手机上没有残留的 scrcpy-server 进程，电脑上没有残留的 adb forward（adb forward --list 为空）
- [ ] #4 若 voice-call-downlink 不可用，确定替代方案（voice-call 或其他）
<!-- AC:END -->
