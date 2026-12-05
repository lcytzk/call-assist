---
id: CA-17
title: 删除阿里云端识别：阿里同传、阿里 Qwen（保留本地 Qwen3-ASR）
status: Done
assignee: []
created_date: '2026-12-05 13:06'
updated_date: '2026-12-05 13:34'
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
- [x] #1 设置里识别只剩 ElevenLabs / Soniox / 本地 Qwen3-ASR
- [x] #2 旧偏好 qwen / qwen-livetranslate 自动迁移到本地 Qwen3-ASR，且识别服务自带翻译的相关分支随之清理
- [x] #3 dashscope 适配器、key 检测、测试与夹具删除，DASHSCOPE_API_KEY 不再要求
- [x] #4 测试、构建、verify_launch 通过；文档同步；已提交
<!-- AC:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
删除阿里同传（qwen-livetranslate）和阿里 Qwen（qwen）两个云端识别：适配器 dashscope / dashscope-stream / qwen / qwen-livetranslate、批量 qwen、夹具、测试、key 检测里的 DashScope 分支与 WebSocket 探测、DASHSCOPE_API_KEY / DASHSCOPE_REGION 及 saveSetting 全部删除；设置页和开关面板只剩 ElevenLabs / Soniox / 本地 Qwen3-ASR。旧偏好 qwen / qwen-livetranslate（recognizer、scheme、sttProvider 任一代存法）迁移到本地 Qwen3-ASR（recognizers.test 覆盖，实测浏览器打开显示本地 Qwen3-ASR）。识别服务自带翻译的分支只剩 Soniox 同时翻译（alwaysTranslates、modelId、按模型分开的 key 检测一并清理）。bench-local/cloud.mts 去掉两个已删适配器，cloud_audio31.mts 本来就不用适配器，只需手动放 DASHSCOPE_API_KEY。api 656 条、web 测试通过，tsc / 构建 / verify_launch 通过；SPEC、DESIGN、.env.local.example 已同步。
<!-- SECTION:FINAL_SUMMARY:END -->
