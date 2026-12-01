# 电话助手：设计

## 数据流

```
来源 ──► 单声道 Int16 / 48 kHz PCM ──► 前端 PcmBus ──► 消费者
                                                       ├ LevelMeter（电平）
                                                       ├ WaveformBuffer（波形）
                                                       ├ SampleRing（最近 60 秒 → WAV）
                                                       ├ SessionStats（时长 / 速率 / 断流）
                                                       ├ MonitorPlayer（监听，AudioWorklet）
                                                       └ （以后）语音识别
```

`PcmConsumer { onPcm(samples: Int16Array, sampleRate: number); onReset?() }` 是下游唯一要实现的接口（`apps/web/src/lib/pcm.ts`）。

## 来源

| id | 实现 | 采集 |
|---|---|---|
| `android-call` | 后端 scrcpy-server | `audio_source=voice-call-downlink`，只有通话对方 |
| `android-call-both` | 后端 | `voice-call`，双方，排查用 |
| `android-media` | 后端 | `output`，整机输出；手机自己会静音 |
| `android-media-dup` | 后端 | `playback` + `audio_dup=true`，手机照常出声；Android 13+ |
| `mac-input` | 浏览器 | `getUserMedia`，关掉回声消除 / 降噪 / 自动增益，AudioWorklet 取样 |
| `test-tone` | 后端合成 | 440 Hz，响 1 秒停 1 秒，不用手机验证整条链路 |

## 直接对 scrcpy-server 说话（不用 scrcpy 命令行）

对照 scrcpy v5.0.1 的 `Options.java` / `DesktopConnection.java` / `Streamer.java` / `AudioRawRecorder.java` 写成：

1. `adb push <scrcpy-server> /data/local/tmp/scrcpy-server.jar`
2. `adb forward tcp:0 localabstract:scrcpy_<scid>`（`tcp:0` 让 adb 分配本地端口并打印出来）
3. `adb shell CLASSPATH=/data/local/tmp/scrcpy-server.jar app_process / com.genymobile.scrcpy.Server <版本> scid=<8 位十六进制> log_level=info tunnel_forward=true video=false control=false audio=true audio_codec=raw audio_source=<源> [audio_dup=true] send_device_meta=false send_frame_meta=false send_dummy_byte=true cleanup=true`
4. 连本地端口。服务端用 `tunnel_forward` 监听，adb 在服务端还没监听时也会先接受再断开，所以以 **dummy byte**（`send_dummy_byte=true`）为连接真实的证据，没收到就重试（最多 8 秒，期间 shell 提前退出则报错）。
5. 之后是 4 字节 codec id：`0x00726177`（"\0raw"）= 正常；`0` = 手机端没能开始采集（服务端把原因写进 shell 的 stdout，我们原文展示）；`1` = 配置错误。5.0.1 的选项叫 `send_stream_meta`（不是旧版的 `send_codec_meta`），默认开，我们保留它，这样才能区分「采集失败」和「4 个静音采样」。
6. 之后是裸 PCM：s16le、48 kHz、立体声（`send_frame_meta=false`，没有包头）。后端取左右平均下混为单声道，重新切成 20 ms（960 采样）的帧，经 WebSocket 以二进制发给浏览器。

版本参数必须等于 scrcpy-server 自身版本，取 `scrcpy --version`。scid 必须是 0 到 0x7fffffff（服务端按有符号 32 位解析）。

### 清理

停止、WebSocket 断开、进程 SIGTERM / SIGINT / SIGHUP / exit 时：关闭 socket、杀掉本地 `adb shell`、`adb forward --remove tcp:<port>`、并在手机上 `pkill -f "[s]cid=<scid>"`（方括号避免匹配到包着这条命令的 shell；只杀自己这次的 scid，不会动用户自己开的 scrcpy）。退出处理器里用同步方式执行。

## 后端 API

- `GET /api/health`
- `GET /api/devices` → `{ status, adb, scrcpy, devices[] }`，`status`：`ready | no_device | unauthorized | offline | adb_missing | adb_error`；设备含 model / Android 版本 / SDK。
- `WS /api/stream?source=<id>&serial=<serial>` → 二进制帧 = Int16LE 单声道 48 kHz；文本帧 = JSON：`status`（starting / streaming / stopped）、`error`（message + details，details 是服务端日志原文）、`log`、`stats`（每秒：总字节、字节/秒、断流数）。同一时刻只有一个采集，新的会停掉旧的。浏览器发文本 `stop` 或直接断开即停止。
- 只接受同源或本机 Origin 的 WebSocket（通话声音很敏感，不让别的网站连）。

## 前端

`apps/web`：App（页面）、`hooks/use-capture`（会话与各消费者）、`lib/capture-client`（WebSocket 来源、麦克风来源、监听播放）、`public/pcm-worklet.js`（采集与播放两个 AudioWorkletProcessor）。

## 测试

- 后端 Vitest：下混与重新切帧、`adb devices -l` 解析、scrcpy 参数构造与流头解析、测试音、Origin 判断、以及用假的 adb + 假的 scrcpy socket 跑完整条 `AndroidCapture`（含重试、报错原文、清理调用）。
- 前端 Vitest：转换、电平、WAV 编码、环形缓冲、波形缓冲、格式化。
- 链路：`node apps/api/scripts/check-stream.mjs <port> test-tone 4`。
