---
id: CA-15
title: '验证：经 USB 调试把 Mac 的声音注入手机麦克风（scrcpy PR #6439）'
status: In Progress
assignee: []
created_date: '2026-12-05 12:47'
updated_date: '2026-12-05 12:56'
labels:
  - research
  - tts
dependencies: []
ordinal: 15000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
用户想让合成的日语直接进通话：手机把 Mac 送来的声音当成麦克风。scrcpy 未合并的 PR #6439（Forward client audio，AudioPolicy 注入）可能做到；有报告称通话 app 仍用内置麦克风。先准备好实验版和测试脚本，再连手机在楽天 Link 通话里实测。注意：楽天 Link 有桌面版（service.link.link/desktop），通话方式以后可能变，输出要做成通用的。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 PR #6439 的 scrcpy（客户端 + server）在这台 Mac 上编好或取到构建产物，放在 bench-local/data/inject/
- [x] #2 准备好注入用的日语语音（AivisSpeech 猩々博士）和一条命令即可开始的测试脚本
- [ ] #3 连手机实测：楽天 Link 通话里对方能否听到注入的声音，结论写进任务
- [ ] #4 不在本机外放声音；不装系统驱动除非用户同意
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-05 准备完成（83af553）：PR 分支 Cabbache/scrcpy forward-client-microphone@d067ba5 本机编译（客户端 + server 4.1，须成对用），JDK17 + SDK 在 bench-local/data/inject（789MB）。机制：shell 身份 AudioPolicy LOOP_BACK mix + MIX_ROLE_INJECTOR，匹配 DEFAULT/MIC/VOICE_COMMUNICATION/UNPROCESSED，Android 13+。可直接读文件并循环。测试：bench-local/inject/test.sh voice|tone。先手机录音机测，再楽天 Link 真实通话测；测前要停 call-assist 的采集。

2026-12-05 实测（OPPO PHY110 / Android 17 / 楽天 Link，src=VOICE_COMMUNICATION）：录音机能录到注入声音；先注入后拨号——对方听不到；通话接通（Rakuten 开始 VOICE_COMMUNICATION 录音）后再启动注入——用户反馈「可以」。结论：注入可行，但必须在通话录音开始之后注册。待确认：注入时用户自己的声音是否还能被对方听到。测试后已停注入、清掉手机上的 4.1 server，call-assist 已重新以 prod 启动。
<!-- SECTION:NOTES:END -->
