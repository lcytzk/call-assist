---
id: CA-2
title: 第 1 批真机验证：真实通话里 voice-call-downlink 能否采到对方声音
status: In Progress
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
- [ ] #1 打一通普通电话（手机自带拨号），android-call（voice-call-downlink）能录到对方且听不到自己（或记录为什么不行）——未测，留待用户实测
- [x] #2 每个来源的结果（成功 / 报错原文）写进任务笔记（见下面的验证记录）
- [ ] #3 停止后手机上没有残留的 scrcpy-server 进程，电脑上没有残留的 adb forward（adb forward --list 为空）
- [x] #4 voice-call-downlink 在楽天 Link（VoIP）上不可用，替代方案：playback + audio_dup（「手机声音」），加自动放大
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
真机验证记录（OPPO PHY110，ColorOS，Android 17，USB）：

- `playback` + `audio_dup=true`（`android-media-dup`）：手机视频（YouTube）干净，约 -35 dBFS RMS，手机照常播放。楽天 Link 通话（`jp.co.rakuten.mobile.rcs`，VOICE_COMMUNICATION 的 AudioTrack，MODE_IN_COMMUNICATION）：只有对方的声音，能听清，但小约 30 dB（RMS -50 到 -94 dBFS，对方静音时底噪约 -93 dBFS），+30 dB 后清楚。
- `output`、`voice-call`、`voice-call-downlink`：楽天 Link 通话期间都是纯数字静音。`output` 还会让手机静音，已从界面移除。
- 普通电话（手机自带拨号）：**没有测**。`voice-call-downlink` 是唯一候选，已放进设置里作为实验选项（默认关）。

遗留（需要用户实测）：1) 先按「开始」再拨号，`playback` 采集要在通话切到 MODE_IN_COMMUNICATION 之后仍拿得到声音，通话结束再打下一通也不用重新开始；2) 普通电话 + `voice-call-downlink`。
<!-- SECTION:NOTES:END -->
