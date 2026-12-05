---
id: CA-17
title: 删除阿里云端识别：阿里同传、阿里 Qwen（保留本地 Qwen3-ASR）
status: To Do
assignee: []
created_date: '2026-12-05 13:06'
labels:
  - cleanup
dependencies: []
ordinal: 17000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
用户要求去掉调用阿里 API 的两个识别选项 qwen-livetranslate（阿里同传）和 qwen（阿里 Qwen，DashScope）。保留 本地 Qwen3-ASR、ElevenLabs、Soniox。存了旧选择的浏览器迁移到本地 Qwen3-ASR；DASHSCOPE_API_KEY 及只为它们服务的 key 检测、适配器、测试、夹具一起删；文档同步。等 CA-16 第一步完成后再做，避免同时改设置页。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 设置里识别只剩 ElevenLabs / Soniox / 本地 Qwen3-ASR
- [ ] #2 旧偏好 qwen / qwen-livetranslate 自动迁移到本地 Qwen3-ASR，且识别服务自带翻译的相关分支随之清理
- [ ] #3 dashscope 适配器、key 检测、测试与夹具删除，DASHSCOPE_API_KEY 不再要求
- [ ] #4 测试、构建、verify_launch 通过；文档同步；已提交
<!-- AC:END -->
