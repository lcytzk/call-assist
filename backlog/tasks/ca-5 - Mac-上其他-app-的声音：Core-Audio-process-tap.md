---
id: CA-5
title: Mac 上其他 app 的声音：Core Audio process tap
status: In Progress
assignee: []
created_date: '2026-12-01 12:55'
updated_date: '2026-12-05 14:26'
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
- [x] #1 可以选一个正在播放的 app 作为来源
- [x] #2 走同一路 48 kHz 单声道 PCM，与其他来源一致
- [x] #3 助手进程随 app 停止而退出
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-05 用户要支持「楽天 Link 桌面版在 Mac 上通话」：对方声音用 process tap 从楽天 Link 进程取（本任务）；合成日语 + 我的麦克风混音送进虚拟麦克风（BlackHole，需用户自己装，要管理员密码），楽天 Link 的麦克风选它。先做后端与 Swift 助手，界面等开关面板改完再接。

2026-12-05 页面已接：开关面板「通话方式」（手机 / Mac 上的 app）、对方声音来自下拉、虚拟麦克风组、代我说输出换成 Mac 虚拟麦克风 / 本机播放。AC 在代码和测试里验证（选 app、同一路 PCM 管线、助手随停止退出）。真实采集仍等用户在系统弹窗里点允许「屏幕与系统音频录制」、安装楽天 Link 桌面版和 BlackHole；这台 Mac mini 没有麦克风，混音也没法真测。
<!-- SECTION:NOTES:END -->
