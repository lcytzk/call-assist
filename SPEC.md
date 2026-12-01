# 电话助手

> 打日本店铺电话时，实时显示对方说的话（日语 + 假名 + 中文），并建议一句简短的日语回复（大号假名）；以后也能翻译手机上播放的任何视频。

## v1 scope（第 1 批：只做「声音进来」）

- [x] 把手机通话里对方的声音（scrcpy 音频源 `voice-call-downlink`）干净地接进 app
- [x] 其他来源统一成同一路 PCM：通话双方（排查）、手机整机输出（静音 / 出声两种）、Mac 输入设备、后端合成测试音
- [x] 实时电平（RMS + 峰值，dBFS）、滚动波形、时长 / 速率 / 断流计数
- [x] 监听开关（默认关）、最近 60 秒环形缓冲、「保存最近 60 秒」生成可内嵌播放与下载的 WAV
- [x] 手机状态与 scrcpy-server 报错原文直接显示在界面和日志里
- [ ] 真机验证：用真实通话确认 `voice-call-downlink` 是否可用（见任务 CA-2）

## Later

- 第 2 批：语音识别。接入点是前端 `PcmBus` 的 `PcmConsumer.onPcm(Int16Array, sampleRate)`。候选：ElevenLabs Scribe realtime / Soniox / Deepgram；先比速度，再比价格。
- 第 3 批：日语 → 假名 + 中文，并用 OS 的 `/_os/llm`（带 ModelSettings）给出简短日语回复建议，大号假名展示。每次用户操作只调一次模型。
- Mac 上其他 app 的声音：Core Audio process tap（macOS 14.4+），作为新的「来源」接入同一路 PCM。
- 翻译手机上任何正在播放的视频（来源用 `android-media` / `android-media-dup`，下游不变）。

## Data

不保存任何数据：录音只在浏览器页面里（Blob URL），关页面即没有；偏好（来源、手机、麦克风）存 localStorage。后端无数据库。

## Stack

形状：`web+ts` 进程型 app（Hono on Node + React/TS/Vite + shadcn/ui），一个端口同时提供构建后的前端、`/api` 与 WebSocket。

为什么要进程：后端要派生 `adb` / `adb shell`（app_process 跑 scrcpy-server）子进程，管理 `adb forward`，并把 PCM 从本地 TCP 转成 WebSocket 推给浏览器；isolate / static 没有子进程，做不到。

第 1 批不用大模型，不涉及 `/_os/llm`。

## Assumptions

- 只需要对方的声音；用户自己说话走自己的耳机 / 手机麦克风，app 不采集。
- 手机用 USB 连接并开了 USB 调试；Android 11 以上（scrcpy 音频采集的下限），`playback` + dup 需要 Android 13 以上。
- Mac 已装 `adb` 与 `scrcpy`（5.0.1，需与自带的 scrcpy-server 同版本）；后端按环境变量 `ADB_PATH` / `SCRCPY_PATH` / `SCRCPY_SERVER_PATH`，其次 PATH 与常见 Homebrew 目录查找。
- 通话音频能否被 `voice-call-downlink` 采到取决于机型 / ROM；采不到时服务端会给出原文报错，这是第 1 批要弄清的事。
