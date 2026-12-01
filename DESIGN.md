# 电话助手：设计

## 数据流

```
手机 ──scrcpy-server──► 后端：下混 + 20 ms 切帧 ──► 自动增益 ──┬─► 说话检测（噪声底 + 持续超过 0.3 s）
                                                              ├─► 录音（降到 16 kHz，边收边写 audio.wav）
                                                              └─► WebSocket（仅「开始」之后）──► 前端 PcmBus
                                                                                                ├ LevelMeter（电平，放大后）
                                                                                                ├ WaveformBuffer（波形）
                                                                                                ├ SessionStats（时长 / 速率 / 断流）
                                                                                                ├ MonitorPlayer（监听，AudioWorklet）
                                                                                                └ （以后）语音识别
```

`PcmConsumer { onPcm(samples: Int16Array, sampleRate: number); onReset?() }` 是下游唯一要实现的接口（`apps/web/src/lib/pcm.ts`），收到的是放大之后的音频。

## 来源

用户只看到一个：「手机声音」。其余是后端能力，不进主界面。

| id | 采集 | 用途 |
|---|---|---|
| `android-media-dup`（默认） | `audio_source=playback` + `audio_dup=true`，手机照常出声；Android 13+ | 楽天 Link 等网络电话、手机里的视频 |
| `android-call`（设置里的实验选项） | `audio_source=voice-call-downlink` | 手机自带拨号的普通电话，未验证 |
| `test-tone` | 后端合成 440 Hz，响 1 秒停 1 秒 | 自动化测试与脚本，界面不可达 |

## 链路的生命周期：预热、开始、停止

一个页面一条 WebSocket（`/api/stream`），连接即启动采集（预热）：

- 页面开着且有一台已授权手机时前端自动连接；换来源（设置里的实验开关）就断开重连；关页面 / 停掉 app 即拆掉。同一时刻后端只有一条链路，新的会替换旧的。
- 预热时后端照常读 PCM、跑增益和说话检测，但不发送、不录音。文本消息 `begin` 之后才开始发送并写一个新录音；`stop` 结束录音但保持预热，下一次「开始」同样立刻生效。`agc:1|0` 实时切换自动放大。查询参数：`source`、`serial`、`agc`、`record=1`（连上就开始，脚本和冷启动测量用）。
- 状态消息：`status { state: starting | streaming | reconnecting | stopped, recording, sessionId? }`；`levels`（每 250 ms：原始 / 放大后 RMS 与峰值、增益、`speaking`，只在录音时发）；`stats`（每秒：字节、速率、断流、重连）；`recorded`（录音存好并裁剪后的摘要）；`error`、`log`。
- 为了启动快：采集前先用 `sha1sum` 比对手机上的 scrcpy-server，一致就不 push；`adb forward` 与这一步并行；连接重试间隔 50 ms。

## 自动增益（`apps/api/src/gain.ts`）

对 20 ms 的单声道 48 kHz 帧：

- 目标 -20 dBFS RMS，最大 +40 dB、最小 -20 dB。增益向「目标 - 帧 RMS」靠拢：升得慢（时间常数 1.5 s），降得快（60 ms）。
- 噪声门：帧 RMS 低于 -80 dBFS（楽天 Link 的底噪约 -93）时增益不动，不把底噪放大成噪声。
- 限幅：每帧用该帧峰值算出不超过 -1 dBFS 的增益上限，增益立刻降到上限；上升用帧内线性渐变，下降整帧一次到位，所以任何采样都不会被放大到超过上限。
- 关掉「自动放大」就是 0 dB 直通。原始与放大后电平都发给界面（「原始 -xx dB · 放大 +yy dB」）。

## 说话检测与裁剪（`voice-activity.ts`）

同一个检测既驱动「对方在说话 / 等待对方说话」，也用来裁剪录音：

- 噪声底 = 最近 10 秒里最安静一帧的 RMS（下限 -96 dBFS）。一帧「像说话」= RMS 高于噪声底 8 dB 且高于 -85 dBFS，或高于 -40 dBFS（防止一开始就很响时噪声底追上来）。
- 像说话的帧在 0.3 秒内（允许 0.15 秒以内的缺口，音节间隙不算断）持续出现才算说话；最后一帧像说话的帧之后 0.4 秒内保持「说话」。
- 裁剪：找第一段和最后一段确认的说话，前后各留 0.5 秒，其余去掉；中间的停顿不动。输入是存下来的 16 kHz 音频（放大之后），所以重启后也能补做。没有说话时只留 1 秒，`session.json` 里 `speech: false`，列表标「无声音」。
- 先写 `audio.wav.trimming`，写成功才改名覆盖原文件；失败则保留完整录音并记 `error`。裁剪偏移写在 `session.json` 的 `trim`（`startSec` 是保存下来的音频在原始时间线上的起点，转写时间 + `startSec` = 通话时间）。

## 录音存储（`session-store.ts`）

- `data/sessions/<YYYY-MM-DD_HHMMSS>/audio.wav` + `session.json`，目录在 `.gitignore` 里；环境变量 `SESSIONS_DIR` 可改。
- 16 kHz 单声道 16 位（48 kHz 经 33 阶加窗 sinc 低通后三抽一）。边收边写，头部大小先写 0，停止时回填；进程被杀后下次启动时发现 `finalized: false` 的目录会补头、裁剪、补完 `session.json`。不足 0.5 秒的录音直接丢弃。
- API：`GET /api/sessions`、`GET /api/sessions/:id`、`GET /api/sessions/:id/audio`（支持 Range；`?download=1` 下载）、`DELETE /api/sessions/:id`（录音中 409）。id 严格匹配时间戳格式，防路径穿越。浏览器请求的 Origin 必须是本机或同源。

## 断线重连与手机状态

- `DeviceWatcher` 长期运行一个 `adb track-devices -l`（退出了 1 秒后重启），解析长度前缀帧，维护设备状态；model / Android 版本每台新手机只读一次。变化通过 `GET /api/devices/events`（SSE）推给页面，页面另外每 5 秒轮询 `/api/devices` 并在标签页重新可见时刷新；手动刷新按钮保留（`?refresh=1` 直接问 adb）。
- `ResilientCapture` 包着 `AndroidCapture`：手机从 watcher 看不到 / 变成 offline 时立刻停掉当前采集，等 watcher 报告手机回来，再用新的 scid 重新采集同一来源，直到用户停止。socket 意外结束同样重来。停不掉的东西（手机离线时 `forward --remove`、`pkill`）记下来，手机回来后补做。
- **静音不是断流**：判断断了只看手机是否在、server 是否关了 socket、手机是否拒绝，不看有没有声音。
- 手机明确拒绝这个来源（流头 codec id 0 / 1，例如普通电话来源不被允许）且从没成功过时不重试，直接报错；手机在、但连续 5 次启动都没成功时也报错，避免无限空转。

## 直接对 scrcpy-server 说话（不用 scrcpy 命令行）

对照 scrcpy v5.0.1 的 `Options.java` / `DesktopConnection.java` / `Streamer.java` / `AudioRawRecorder.java` 写成：

1. 手机上的 `/data/local/tmp/scrcpy-server.jar` 与本机 jar 的 sha1 一致就跳过，否则 `adb push`。
2. `adb forward tcp:0 localabstract:scrcpy_<scid>`（`tcp:0` 让 adb 分配本地端口并打印出来）
3. `adb shell CLASSPATH=/data/local/tmp/scrcpy-server.jar app_process / com.genymobile.scrcpy.Server <版本> scid=<8 位十六进制> log_level=info tunnel_forward=true video=false control=false audio=true audio_codec=raw audio_source=<源> [audio_dup=true] send_device_meta=false send_frame_meta=false send_dummy_byte=true cleanup=true`
4. 连本地端口。服务端用 `tunnel_forward` 监听，adb 在服务端还没监听时也会先接受再断开，所以以 **dummy byte**（`send_dummy_byte=true`）为连接真实的证据，没收到就重试（最多 8 秒，期间 shell 提前退出则报错）。
5. 之后是 4 字节 codec id：`0x00726177`（"\0raw"）= 正常；`0` = 手机端没能开始采集（服务端把原因写进 shell 的 stdout，我们原文展示）；`1` = 配置错误。
6. 之后是裸 PCM：s16le、48 kHz、立体声（`send_frame_meta=false`，没有包头）。后端取左右平均下混为单声道，切成 20 ms（960 采样）的帧。

版本参数必须等于 scrcpy-server 自身版本，取 `scrcpy --version`。scid 必须是 0 到 0x7fffffff。

### 清理

停止、WebSocket 断开、进程 SIGTERM / SIGINT / SIGHUP / exit 时：关闭 socket、杀掉本地 `adb shell`、`adb forward --remove tcp:<port>`、并在手机上 `pkill -f "[s]cid=<scid>"`（方括号避免匹配到包着这条命令的 shell；只杀自己这次的 scid，不会动用户自己开的 scrcpy）。退出处理器里用同步方式执行，并把没写完的录音头补好（裁剪留到下次启动）。

## 前端

`apps/web`：App（页面）、`hooks/use-capture`（链路、预热状态与各消费者）、`hooks/use-devices`（SSE + 轮询）、`hooks/use-sessions`、`lib/capture-client`（WebSocket 链路与监听播放）、`components/status-panel`（大状态与说话指示）、`components/sessions-list`、`public/pcm-worklet.js`（监听播放）。主界面没有来源选择：手机状态、一个大的开始 / 停止、状态、电平、自动放大与监听开关、录音列表；设置里折叠着实验选项。

## 测试

- 后端 Vitest：增益（目标、慢升、+40 上限、底噪不放大、突发不削波）、说话检测与裁剪、三抽一降采样、录音存储（裁剪、无声音、崩溃恢复、删除）与 HTTP 接口（Range、409、404）、`adb track-devices` 帧解析与设备状态、`ResilientCapture`（掉线重连、静音不重连、拒绝不重试、遗留清理）、下混与切帧、`adb devices -l` 解析、scrcpy 参数与流头、Origin、以及用假 adb 与假 scrcpy socket 跑完整条 `AndroidCapture`（含跳过 push、重试、报错原文、清理）。
- 前端 Vitest：电平、波形、格式化。
- 整合：`node apps/api/scripts/fake-phone-e2e.cjs`（在 apps/api 下运行）用假 adb（`track-devices`、offline、absent）和假 scrcpy socket 跑真实后端：预热、开始、手机掉线、回来、再消失再回来，检查重连状态、出帧与清理调用。
- 链路：`node apps/api/scripts/check-stream.mjs <port> test-tone 4`（`MODE=cold` 测冷启动；手机用 `node ... <port> android-media-dup 10 <serial>`，量出开始到第一帧的时间与原始 / 放大电平）。
