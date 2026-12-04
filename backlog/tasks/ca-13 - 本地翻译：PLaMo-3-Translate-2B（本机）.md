---
id: CA-13
title: 本地翻译：PLaMo 3 Translate 2B（本机）
status: In Progress
assignee: []
created_date: '2026-12-04 12:49'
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
- [ ] #1 选中才启动并预热，切换/关页面/停 app 后退出，无孤儿
- [ ] #2 按句子顺序翻译，历史按 8 句一块丢弃（h8c），新通话和重新开始时清空
- [ ] #3 中文边生成边显示；失败时日语保留并显示错误，不回退云端
- [ ] #4 假手机端到端实测延迟与内存
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1 抽出本地子进程通用部分；2 local-mt（setup/worker/engine）；3 页面设置与对话；4 测试与端到端
<!-- SECTION:PLAN:END -->
