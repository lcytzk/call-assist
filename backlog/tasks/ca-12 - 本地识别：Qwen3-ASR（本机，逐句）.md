---
id: CA-12
title: 本地识别：Qwen3-ASR（本机，逐句）
status: Done
assignee: []
created_date: '2026-12-04 10:42'
updated_date: '2026-12-04 11:08'
labels: []
dependencies: []
ordinal: 12000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
设置里新增本地识别（Qwen3-ASR，MLX，本机 GPU），无需 key；只在选中时启动本地进程，切走和停 app 时退出。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 选型实测（运行库、量化、缓存、热词、静音噪声）
- [x] #2 选中才启动，切换和停 app 后进程退出，无孤儿
- [x] #3 对方声音按停顿切句，下游与云端一致
- [x] #4 假手机端到端实测延迟与内存
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1 bench-local/qwen_tune.py 对比；2 apps/api/src/local-asr（子进程走 stdin/stdout，不开端口）；3 UtteranceSession 复用于对方一路，切句加安静点切分；4 页面设置与状态；5 测试与端到端
<!-- SECTION:PLAN:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
新增本地 Qwen3-ASR 识别（mlx-audio 8bit，子进程 stdin/stdout）。假手机端到端：说完到上屏 p50 0.98 s / p90 1.34 s，常驻 2.6 GB。选中启动、切换立即退出、关页面 20 s 后退出、停 app 和 SIGKILL 后端后无残留。未验证：真实电话、手机宽度页面。
<!-- SECTION:FINAL_SUMMARY:END -->
