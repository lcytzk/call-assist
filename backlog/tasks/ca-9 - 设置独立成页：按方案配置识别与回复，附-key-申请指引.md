---
id: CA-9
title: 设置独立成页：按方案配置识别与回复，附 key 申请指引
status: To Do
assignee: []
created_date: '2026-12-02 02:16'
labels: []
dependencies: []
priority: high
ordinal: 9000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
设置从主页的折叠区搬到独立的设置页。用户先选一个方案（识别服务 + 回复模型的组合），页面只展开所选方案的区块：需要哪些 key、每个是否已配置、在页面里填 key（只写不回显，存进 .env.local），以及去哪里申请、怎么拿到 key 的简短步骤。通用项（回复模型高级选项、难度、实验选项）放在下面。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 主页不再有设置折叠区；标题栏有设置入口，进入 /settings 独立页，有返回，浏览器后退可用
- [ ] #2 方案：ElevenLabs+DeepSeek、阿里 Qwen+DeepSeek、Soniox+DeepSeek、只要建议回复（手动输入）；选择存 localStorage，决定开始时用哪个识别服务
- [ ] #3 每个方案区块列出所需 key 的状态，可在页面填写保存（写入 .env.local，值不回显、不进日志），并有申请步骤与官网链接
- [ ] #4 主页显示当前方案与是否可用的一行状态，未配置时可点去设置
- [ ] #5 桌面宽屏与手机宽度都正常显示；测试与 verify_launch 通过
<!-- AC:END -->
