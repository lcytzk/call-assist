# 电话助手

> 打日本店铺电话时，实时显示对方说的话（日语 + 假名 + 中文），并建议一句简短的日语回复（大号假名）；以后也能翻译手机上播放的任何视频。

## 使用流程

1. 打开 app，手机用 USB 连着：页面自动在后台把手机的声音通道准备好（「已就绪」）。
2. 按「开始」：立刻生效，页面显示「已启动，正在听」。
3. 在手机上打电话（楽天 Link 或自带拨号）：对方说话时显示「对方在说话」，否则「等待对方说话」。
4. 按「停止」：这一段存成一条录音（只含对方的声音）。

打电话**之前**就要开始采集：采集要一直开着，穿过通话开始、结束和下一通电话，不需要重新开始。

## 已做（第 1 批：只做「声音进来」）

- [x] 来源只有一个：「手机声音」（scrcpy `playback` + `audio_dup`），手机照常出声。「普通电话」（`voice-call-downlink`）只作为设置里的实验选项，默认关。
- [x] 后端自动增益（目标约 -20 dBFS，最大 +40 dB，慢升快降，限幅不削波，-80 dBFS 以下的底噪不放大），可在页面开关；界面显示原始电平与放大量。
- [x] 断线自动重连：手机断开或音频流中断时显示「手机断开，正在重连…」，手机回来后自动用同一个来源继续，直到用户按停止；重连次数计入统计。
- [x] 提前准备（预热）：页面开着且有一台已授权手机时，后台先把采集跑起来，读掉声音但不发送；按「开始」直接开始送帧。手机上已有同一份 scrcpy-server 时不再 push。
- [x] 一次「开始 → 停止」存成一条录音到磁盘（`data/sessions/<日期_时间>/audio.wav` + `session.json`），边录边写；停止时去掉开头和结尾没有说话的部分（保留约 0.5 秒余量，中间的停顿不动）。
- [x] 录音列表：播放、下载、删除（需确认）。
- [x] 监听开关（把对方的声音在 Mac 上播放）；实时电平、波形、说话状态。
- [x] 手机状态自动刷新（`adb track-devices` 推送，页面 SSE + 5 秒轮询兜底）；只有一台已授权手机时自动选中。

## 真机验证结果（OPPO PHY110，ColorOS，Android 17）

| 来源 | 结果 |
|---|---|
| `playback` + dup（「手机声音」） | 手机视频（YouTube）干净，约 -35 dBFS RMS，手机照常播放。楽天 Link 通话：只有对方的声音、能听清，但小约 30 dB（RMS 在 -50 到 -94 dBFS 之间摆动，对方不说话时底噪约 -93 dBFS），放大 30 dB 后很清楚。 |
| `output`（整机输出） | 手机静音；楽天 Link 通话期间是纯数字静音。已从界面移除。 |
| `voice-call` / `voice-call-downlink` | 楽天 Link 通话期间是纯数字静音（它是 VoIP，不走蜂窝通话通道）。 |
| 普通电话（手机自带拨号）+ `voice-call-downlink` | **没有测过**；这是它唯一的候选。放在设置里作实验选项。 |

结论：楽天 Link 等网络电话和手机里的视频用「手机声音」；声音偏小，所以后端必须做自动放大，再交给语音识别。

## 待验证（需要用户实测）

- 先按「开始」再拨号：`playback` 采集要在通话把音频模式从 MODE_NORMAL 切到 MODE_IN_COMMUNICATION、并创建 VoIP AudioTrack 之后仍然拿得到声音，通话结束、再打下一通也不用重新开始。做成了应该可以，但手上没法打电话，**需要用户实测：先开始，再拨号**。
- 普通电话 + `voice-call-downlink` 是否可用（CA-2 的遗留项）。

## Later

- 第 2 批：语音识别。接入点是前端 `PcmBus` 的 `PcmConsumer.onPcm(Int16Array, sampleRate)` 与后端每条录音的 `session.json`（裁剪偏移已存，转写时间可换算回通话时间）。候选：ElevenLabs Scribe realtime / Soniox / Deepgram；先比速度，再比价格。
- 第 3 批：日语 → 假名 + 中文，并用 OS 的 `/_os/llm`（带 ModelSettings）给出简短日语回复建议，大号假名展示。每次用户操作只调一次模型。
- Mac 上其他 app 的声音：Core Audio process tap（macOS 14.4+），作为新的来源。
- 翻译手机上任何正在播放的视频（来源同「手机声音」，下游不变）。

## Data

录音存在 app 目录的 `data/sessions/`（已 git 忽略）：16 kHz 单声道 16 位 WAV（约 1.9 MB / 分钟，够语音识别，比 48 kHz 小三倍）和 `session.json`（开始 / 结束时间、来源、时长、重连次数、裁剪偏移）。偏好（手机、是否用普通电话、自动放大）存 localStorage。没有数据库。

## Stack

形状：`web+ts` 进程型 app（Hono on Node + React/TS/Vite + shadcn/ui），一个端口同时提供构建后的前端、`/api` 与 WebSocket。

为什么要进程：后端要派生 `adb` / `adb shell`（app_process 跑 scrcpy-server）子进程，管理 `adb forward`，把 PCM 从本地 TCP 转成 WebSocket，并把录音写到磁盘；isolate / static 做不到。

目前不用大模型，不涉及 `/_os/llm`。

## Assumptions

- 只需要对方的声音（以及手机里播放的声音），不采集任何麦克风输入，也不录「双方」。
- 手机用 USB 连接并开了 USB 调试；`playback` + dup 需要 Android 13 以上。
- Mac 已装 `adb` 与 `scrcpy`（5.0.1，需与自带的 scrcpy-server 同版本）；后端按环境变量 `ADB_PATH` / `SCRCPY_PATH` / `SCRCPY_SERVER_PATH`，其次 PATH 与常见 Homebrew 目录查找。
