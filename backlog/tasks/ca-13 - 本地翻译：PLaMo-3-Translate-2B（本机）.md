---
id: CA-13
title: 本地翻译：PLaMo 3 Translate 2B（本机）
status: Done
assignee: []
created_date: '2026-12-04 12:49'
updated_date: '2026-12-04 13:21'
labels: []
dependencies: []
ordinal: 13000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
翻译里新增本地选项 PLaMo 3 2B（MLX 4bit，子进程 stdin/stdout，不开端口、不联网）。默认仍是所选模型；只在选中时启动。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 选中才启动并预热，切换/关页面/停 app 后退出，无孤儿
- [x] #2 按句子顺序翻译，历史按 8 句一块丢弃（h8c），新通话和重新开始时清空
- [x] #3 中文边生成边显示；失败时日语保留并显示错误，不回退云端
- [x] #4 假手机端到端实测延迟与内存
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1 抽出本地子进程通用部分；2 local-mt（setup/worker/engine）；3 页面设置与对话；4 测试与端到端
<!-- SECTION:PLAN:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
设置「翻译」里新增本地 PLaMo 3 2B（默认仍是云端模型）。假手机端到端（本地识别+本地翻译，20 句）：说完到日语 p50 1.9-2.0 s / p90 2.1-2.2 s，到中文完整 p50 3.2-3.4 s / p90 3.9-4.1 s。选中启动、切换退出、关页面 20 s 后退出、停后端和 SIGKILL 后无残留。未验证：真实电话。
<!-- SECTION:FINAL_SUMMARY:END -->
