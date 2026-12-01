---
id: CA-6
title: 完善声音采集：只录手机声音、自动放大、重连、预热、整段录音
status: In Progress
assignee: []
created_date: '2026-12-01 13:30'
labels: []
dependencies: []
priority: high
ordinal: 6000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
真机测试后完善第 1 批：用户只要对方 / 手机播放的声音，不要输入，主界面不选来源。包括：来源收成「手机声音」（普通电话只在设置里作实验选项）、后端自动放大、断线自动重连、页面开着就预热让「开始」立刻生效、一次开始到停止存成一条去掉前后无声的录音（可播放、下载、删除）、手机状态自动刷新。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 主界面没有来源选择，只有手机状态、开始 / 停止、状态、电平、自动放大与监听开关、录音列表；设置里折叠着「实验：普通电话」，默认关；删掉麦克风与 Mac 输入、双方通话、整机输出、测试音（界面）
- [x] #2 后端自动放大有单元测试：-60 dBFS 的语音到约 -20 dBFS，-93 dBFS 底噪不被放大，突发不削波；界面显示原始与放大量，有开关
- [ ] #3 重连：手机断开时显示「手机断开，正在重连…」，回来后自动继续同一个来源，静音不当作断流；用真机 `adb reconnect` 验证（已用假 adb 整合测试验证，真机待验证：写作时手机没有接在电脑上）
- [ ] #4 预热：页面开着时采集已在后台跑，按开始立刻出帧；量出冷 / 热启动从 begin 到第一帧的时间（热启动已量：测试音 20 ms；真机冷 / 热待量）
- [x] #5 一次开始到停止存成一条录音（data/sessions，边写边存），去掉前后无声部分并记录裁剪偏移；列表可播放、下载、删除（需确认）；有接口测试
- [x] #6 手机状态由 adb track-devices 推送自动刷新，页面 SSE + 5 秒轮询兜底
- [x] #7 桌面 1920 与手机宽度的页面检查；全部 Vitest 通过；record_change 后 prod 的 verify_launch 通过
<!-- AC:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
已完成并上线（prod）：来源收成「手机声音」，普通电话只在设置里作实验选项；后端自动增益；ResilientCapture + adb track-devices 的断线重连；页面开着就预热、「开始」立刻出帧；一次开始到停止存成一条录音（16 kHz，边录边写，裁剪前后无声，崩溃后可恢复），列表可播放、下载、删除；手机状态 SSE + 5 秒轮询自动刷新。api 74 个、web 9 个 Vitest 通过；用假 adb + 假 scrcpy socket 的整合测试验证了预热、开始、手机掉线两次又回来、重连计数与清理；浏览器 1920 与 390 宽检查过（用假 WebSocket 演示各状态）。

未验证（写作时手机没有接在电脑上，adb devices 为空）：真机上的冷 / 热启动耗时、`adb reconnect` 重连、真机上增益后的实际电平；需要用户实测：先按「开始」，再拨号（楽天 Link 和自带拨号各一次），再挂断后拨下一通；普通电话 + voice-call-downlink 仍未测（CA-2）。
<!-- SECTION:FINAL_SUMMARY:END -->
