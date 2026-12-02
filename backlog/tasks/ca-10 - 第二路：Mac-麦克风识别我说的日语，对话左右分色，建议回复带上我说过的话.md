---
id: CA-10
title: 第二路：Mac 麦克风识别我说的日语，对话左右分色，建议回复带上我说过的话
status: In Progress
assignee: []
created_date: '2026-12-02 13:12'
updated_date: '2026-12-02 13:55'
labels: []
dependencies: []
ordinal: 10000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
用户也会用日语说话，有时不照建议说。把 Mac 麦克风作为第二路输入单独识别（speaker=me），对话里对方在左、我在右，颜色不同；建议回复的上下文包含我实际说过的话。后端已在 ce21157 接好（pushMicPcm、micStt、speaker 标记），本任务做前端与上下文。
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 设置里有「我的麦克风」开关和设备选择，开着时开始通话就采集 Mac 麦克风（16 kHz 二进制帧送后端），没有麦克风或被拒绝时提示原因、对方那路照常工作，插上麦克风后可自动接上
- [x] #2 对话区按聊天布局：对方靠左、我靠右，两种不同的颜色；我正在说的部分（partial）显示在右侧
- [x] #3 我说的话不触发建议回复，但之后每次请求建议回复都把它作为「用户（刚才说）」放进上下文；我说完后当前建议标为已过时
- [x] #4 状态栏分别显示两路识别状态与我的麦克风电平
- [ ] #5 桌面宽屏与手机宽度下都正常显示；typecheck 与测试通过，新逻辑有测试
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
b0e6202：前端实现（mic-capture + AudioWorklet 16 kHz、左右聊天布局、sttMe/partialMe、spoken 进上下文、你已回复）。api 592 / web 86 测试通过。OS 侧需给 app iframe 加 allow=microphone，否则跨源 iframe 里 getUserMedia 被拒。真机耳机测试由用户进行。

后续已上线：9a46a26/4c23dd8 模型容忍识别错误并显示推测；55b8a5d 对方停顿后再给建议（默认 1.5 s）；93d4427 两路「没说话不上传」开关（默认关）；13aa1b1 麦克风「逐句（非实时）」识别方式（默认实时）。均未实测，等用户接耳机测试。
<!-- SECTION:NOTES:END -->
