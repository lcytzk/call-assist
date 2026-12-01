---
id: CA-5
title: Mac 上其他 app 的声音：Core Audio process tap
status: To Do
assignee: []
created_date: '2026-12-01 12:55'
labels: []
dependencies: []
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
把 Mac 上某个 app（如 FaceTime、浏览器、会议软件）的输出作为新的来源接入同一路 PCM，不再依赖 BlackHole 这类虚拟声卡。macOS 14.4+ 的 Core Audio process tap，需要一个小的 Swift 助手进程把 PCM 交给后端。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 可以选一个正在播放的 app 作为来源
- [ ] #2 走同一路 48 kHz 单声道 PCM，与其他来源一致
- [ ] #3 助手进程随 app 停止而退出
<!-- AC:END -->
