---
id: CA-1
title: 第 1 批：把手机与 Mac 的声音干净地接进来
status: Done
assignee: []
created_date: '2026-12-01 12:55'
updated_date: '2026-12-01 12:56'
labels: []
dependencies: []
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
电话助手第 1 批：只做音频采集与证明，不做识别和大模型。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 测试音经 后端→WebSocket→UI 走通：字节数与 48 kHz 对得上
- [x] #2 scrcpy-server 的参数、协议头、清理都有单元测试，并用假 adb 跑通整条采集路径
- [x] #3 /api/devices 无手机时返回 no_device；缺 adb 时有明确状态
- [x] #4 界面有电平、波形、监听、60 秒录音与 WAV 下载，手机宽度可用
- [x] #5 verify_launch 通过（dev 与 prod）
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
已按 DESIGN.md 实现
<!-- SECTION:PLAN:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
后端（Hono + ws）：adb/scrcpy-server 采集、测试音、/api/devices、WS /api/stream；前端：来源选择、电平与波形、监听、60 秒录音与 WAV。验证：api 26 个、web 14 个 Vitest 通过；用测试音经 kernel 代理在 dev 与 prod 下收到 48 kHz 字节流；用假 adb + 假 scrcpy socket 跑通整条 AndroidCapture（重试、报错原文、清理）；浏览器 1920 宽与 390 宽截图；verify_launch 通过。未验证：真机（见 CA-2）。
<!-- SECTION:FINAL_SUMMARY:END -->
