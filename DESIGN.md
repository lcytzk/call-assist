# 电话助手：设计

## 数据流

```
手机 ──scrcpy-server──► 后端：下混 + 20 ms 切帧 ──► 自动增益 ──┬─► 说话检测（噪声底 + 持续超过 0.3 s）
                                                              ├─► 录音（降到 16 kHz，边收边写 audio.wav）
                                                              ├─► 降到 16 kHz ──► 语音识别（仅「开始」之后，见「语音识别」）
                                                              └─► WebSocket（仅「开始」之后）──► 前端 PcmBus
                                                                                                ├ LevelMeter（电平，放大后）
                                                                                                ├ WaveformBuffer（波形）
                                                                                                ├ SessionStats（时长 / 速率 / 断流）
                                                                                                ├ MonitorPlayer（监听，AudioWorklet）
                                                                                                └ （识别在后端做，见下）
```

`PcmConsumer { onPcm(samples: Int16Array, sampleRate: number); onReset?() }` 是下游唯一要实现的接口（`apps/web/src/lib/pcm.ts`），收到的是放大之后的音频。

## 第二路输入：用户自己的麦克风

浏览器（`lib/mic-capture.ts`）用 `getUserMedia`（回声消除 / 降噪 / 自动增益）取 Mac 麦克风，AudioWorklet（`public/mic-worklet.js`）每约 20 ms 交出一块，页面降到 16 kHz s16le（`lib/mic-pcm.ts` 的 `Downsampler`），作为二进制消息发到同一条 `/api/stream` ──► `CaptureLink.pushMicPcm` ──► 第二个 `SttSession`（`speaker:"me"`、id 前缀 `me`）。`begin` 配置带 `mic:true`（设置里开着且识别开着），后端不管设备此刻在不在都会启动第二路识别。找不到麦克风时每 3 秒和每次 `devicechange` 重试，中途插上耳机会自动接上；选中的设备被拔掉时退回系统默认。第二路没有说话检测和录音，只有转写；`partial` / `stt_status` / `stt_error` 带 `speaker:"me"`，页面分开存（`partialMe`、`sttMe`）。用户说的定稿不调用模型；之后发给模型的回合里它标 `spoken`，提示词写成「用户（刚才说）」。建议回复在用户说话之后标「你已回复」并变淡（`isReplyStale`）。

### 没说话时不上传识别（省识别费用，默认关）

识别按推流时长计费，两路各有一个开关（设置里「对方：没说话时不上传」「我的麦克风 → 没说话时不上传」，`BeginConfig.micGate` / `otherGate`，都是 `true` 才开；关着时行为和以前完全一样，整路推流）。开了之后 `SttSession` 在 16 kHz 之后、推给识别服务之前过一道 `SpeechGate`（`speech-gate.ts`，自包含，只依赖 `measureFrame` 和 `VoiceActivityDetector`）：20 ms 一帧，噪声底自适应的能量检测，连续约 60 ms 超过阈值才开；开时先补发开口前的预滚（我 500 ms / 对方 700 ms），说完后再多发一段拖尾（我 1200 ms / 对方 1500 ms，必须比识别服务自己的句尾静音 0.5–0.8 s 长，否则它收不到句尾），然后停发。录音（audio.wav）和电平表不受影响，只是不把静音送给识别。静音期间 `SttSession` 每 5 s 调 `SttStream.keepAlive()`：Soniox 发 `{"type":"keepalive"}`；ElevenLabs（官方：15 s 没有任何客户端消息就关连接，不可调）、Qwen3-ASR 和 Qwen LiveTranslate（文档没写空闲超时）发 100 ms 数字静音，这 100 ms 计入已上传时长。识别服务给的时间只算上传出去的音频，`SttSession` 用一张（流时间, 真实时间）分段表把条目的 `startMs/endMs` 映射回通话的真实时间线，所以两路条目的先后顺序不受影响。通话结束时各发一条日志：「对方的声音 / 我的声音：收到 N 秒，上传识别 M 秒（省 X%）」。注意 Soniox 文档写明按「整条流的时长」计费，所以对它只关音频并不省钱，要省得断开连接再重连（未做）。

### 防串音：手机外放的对方声音被麦克风当成「我」（两个开关，默认关）

手机外放对方，Mac 麦克风（「我」一路）会录到同一句话。开关面板「我的识别」组有两个开关（`BeginConfig.muteMicWhileOther` / `dropEchoLines`，偏好同名，都是 `true` 才开，录音中不能改；关着时行为和以前完全一样，有测试守着）。两路只在后端 `CaptureLink` 相遇，所以两件事都做在那里，识别会话（`SttSession` / `UtteranceSession` / 本地逐句）不知道有串音这回事，云端实时和本地逐句两条路径一起受益。

**① 半双工门控**（`crosstalk-gate.ts`）：对方一路本来就在 `forward()` 里跑 `VoiceActivityDetector`；门控用它每帧的 `active`（不是 `speaking`：`speaking` 要连续 300 ms 才确认，开头会漏）记录对方有声的时段（相隔不到 100 ms 的帧并成一段）。「我」的音频块进来时按到达时刻在后端盖章，若 `[到达 - 300 ms, 到达 + 200 ms]` 与对方某个有声时段相交，就把这块换成同样长度的静音再交给识别（不丢样本，识别会话的时间线和录音一致；逐句切分看到静音自然切句）。两个常量：
- 拖尾 `OTHER_TAIL_MS = 300`：手机喇叭到 Mac 麦克风有传播和房间混响，浏览器 AudioWorklet 分块（约 20 ms）加 WebSocket 排队又让「我」比 scrcpy 那路晚一点到；300 ms 盖住这两项加上句尾的余响，再长就开始吃掉用户紧接着开口的头几个字。
- 前瞻 `MIC_LOOKAHEAD_MS = 200`：反过来，scrcpy 有自己的缓冲，同一段声音「我」这路的块可能比对方那路的帧先到后端，所以「我」的块先在后端压住 200 ms，等对方一路的帧追上再判定。代价是开着这个开关时「我」的识别晚 200 ms（不开则没有这个延迟）。两路各自的采样时钟互不相干，所以统一用后端的 `Date.now()`，不去对齐采样序号。

取舍：对方说话时用户同时开口，用户那几秒的话会被静音，识别不到；对方说话中途的短插话（「はい」「ええ」）也会丢。通话里这种重叠本来就少，且重叠时两路在一路里混在一起，识别本来就不可靠；真正解决要做回声消除（拿对方干净的一路当参考信号做 AEC，以后再看）。

**② 文本去重**（`echo-filter.ts`）：「我」一路定稿的句子，与最近 6 秒内对方定稿的句子比较：字符 bigram Jaccard（NFKC、去空白标点、大小写归一），同时比文字和假名读音（`entry.reading.kana`），取大的，所以一个识别服务写成汉字、另一个写成假名的同一句也能对上。阈值 0.6：同一句的识别差异（予約をお願いします / おねがいします）远高于它，用户自己的复述或确认（二名様ですね → 二名ですね，0.5；七時からですね → 七時からでよろしいですか，低于 0.6）低于它；少于 3 个字的不判（「はい」对「はい」不能丢）。命中的句子不进对话、不进 `entries`（所以不写进转写、不送模型），页面收到 `partial(me, "")` 和 `utterance_discard` 清掉占位，后端 `console.debug` 记一条（句子、对应的对方句、分数）。已知局限：只比对方「已定稿」的句子，「我」的回声定稿比对方的定稿先到时比不到（云端实时两路延迟不同时会发生）；这是兜底，主要靠门控。

### 麦克风逐句识别（非实时，默认关）

设置「我的麦克风 → 识别方式」：「实时」（默认，上面的 `SttSession`）或「逐句（非实时）」（`BeginConfig.micMode: "utterance"`，偏好 `micMode`；识别服务没有批量接口时选项禁用并显示「该识别服务不支持逐句」，调用退回实时）。默认配置下麦克风一路仍是实时 `SttSession`，有测试守着。逐句模式只替换麦克风这一路（`utterance-session.ts`），对方一路不变：

- **切句**（`utterance-segmenter.ts`）：16 kHz PCM 过 `SpeechGate`（`UTTERANCE_GATE`：预滚 500 ms、拖尾 700 ms，`MIC_GATE` 不动；`GateRun.speechStartSample` 标出真正开口的位置），一次停顿或满 30 s（强制切）切出一句。
- **消息**：开口时发 `utterance_pending {id: "me-u<N>", startMs}`（`startMs` 是开口位置，麦克风收到的样本数换算，和实时一样）；一句结束后把它包成 WAV 调批量接口，结果发普通的 `final`（同 id，`startMs/endMs` 取自切句，`timing:"estimated"`，`finalMs` = 句尾检测到结果的时间），空文本发 `utterance_discard {id}`，失败发 `utterance_error {id, message}` + 一行日志。key 或账户错误（401/402/403）只报一次 `stt_status error`，之后不再送音频。同时最多 2 个请求在途，结果按 id 应用，停止录音时最多等 15 s 还没回来的。
- **批量接口**（`stt/batch/<provider>.ts`，统一 `transcribeUtterance(wav, opts) => {text, translation?}`，fetch 可注入）：ElevenLabs `POST https://api.elevenlabs.io/v1/speech-to-text`（`xi-api-key`，multipart `file`、`model_id=scribe_v2`、`language_code=ja`、`tag_audio_events=false`、重复的 `keyterms`，文档 <https://elevenlabs.io/docs/api-reference/speech-to-text/convert>）；Soniox 异步接口 `https://api.soniox.com/v1`：`POST /files` → `POST /transcriptions`（`stt-async-v6`、`language_hints`、`context`，需要翻译时 `translation`）→ 每 400 ms 轮询到 `completed`（最多 60 s）→ `GET …/transcript` → 删转写和文件（<https://docs.soniox.com/stt/async/async-transcription>）。只有 Soniox 在开了翻译时顺带返回中文；其他不返回，也不额外调用模型。
- **页面**（`lib/conversation.ts`）：`utterance_pending` 先取消等待中的建议回复（和自己的 partial 一样），并在 `entries` 里按 `startMs` 插一个无文字的占位（`snapshot.recognizing[id]`，右侧蓝色虚线气泡「识别中…」+ 动点，失败时换成「识别失败：…」），`final` 同 id 原位替换；一旦出现过逐句占位，之后的识别结果都按 `startMs` 插入（遇到手动输入的行停止回溯），所以结果晚到也排在开口先后的位置；没出现过逐句时仍按到达顺序，和以前一样。占位不进发给模型的历史。录音里的转写本来就按 `startMs` 排序。

### 本地识别（Qwen3-ASR，`qwen-local`，默认不选）

设置「识别」里的第五项，标「本地」，不需要 key；其他识别服务和默认选择不变。只出日语原文，中文由「翻译」开关下的模型出。

- **安装一次**：`local-asr/setup.sh`（需要 `uv` 和网络）把 Python 环境和模型 `mlx-community/Qwen3-ASR-1.7B-8bit@a8379a2` 放进 `data/local-asr/`（git 忽略，约 2.6 GB；`bench-local/` 里已下过就直接克隆）。没装时设置页显示缺哪个文件和该运行的命令。运行时 `HF_HUB_OFFLINE=1`，通话中不下载任何东西。
- **进程**（`local-asr/worker.py`，`apps/api/src/local-asr/engine.ts`）：后端的子进程，走 stdin / stdout（一行 JSON 头 + 16 kHz s16le），**不开任何端口**，所以没有端口冲突和跨源访问问题。没用 `mlx_audio.server`：它没有预热 / 健康状态 / 缓存上限，默认 CORS 放开，且只靠 CORS 挡不住跨站请求。载入后先跑 1 s 和 8 s 静音预热，再报就绪。GPU 不可用直接报错。MLX 缓存上限 256 MB（实测和 2 GB 一样快）。
- **生命周期**：只在有人「持有」时运行。页面在开关面板的「内存」组里点了「载入本地模型」、选中它且「识别」开着时保持一条 WebSocket `/api/local-asr/ws`（用 WebSocket 不用 SSE：OS 的代理在浏览器断开后不关 SSE 的上游连接）；按「卸载本地模型」或换掉时发 `release`，立即退出；页面直接消失 20 秒后退出（刷新不重新载入）；录音本身也持有。后端退出或被 SIGKILL 时子进程随 stdin 关闭 / 父进程变化退出。意外崩溃自动重启一次，之后显示错误和「重试」。
- **载入中按开始**：音频照常切句，请求在队列里等就绪，不丢。
- **串行与优先级**：模型一次只跑一句，对方的句子排在我的前面。单次超过 60 s 杀掉进程。
- **切句**：两路都复用 `UtteranceSession` / `UtteranceSegmenter`（对方一路 id `s-u<N>`）。停顿 0.5 s 一句，预滚 300 ms；停顿按「比最近 10 秒最响处低 25 dB」判断（`rangeDb`；只看噪声底的话，放大后的房间噪声一直算说话，实测大多数句子顶到上限才切）；最长 18 s，在后三分之一最安静处切开，余下接着算下一句；短于 0.2 s 的响动丢弃。麦克风只有逐句，永远不发云端。
- **防幻觉**：模型对静音和噪声会答「はい。」或无限重复，所以音频先过 Silero VAD（归一化后，有声不足 0.15 s 直接返回空）；生成长度上限 16 + 12 token/秒；同一短语（4 字以上）连说 5 次以上折成一次。
- **页面**：对方的占位「识别中…」在左侧，按 `startMs` 排；定稿后走和云端一样的流程（读音、翻译、等停顿再建议回复、转写保存）。对方下一句还在识别时，「停顿」不计时。

**选型实测**（M2 Pro 16 GB，`bench-local/qwen_tune.py`，97 段）：

| 运行库 / 量化 | p50 / p90 s | 进程峰值 GB | 结论 |
|---|---|---|---|
| mlx-audio 8bit | 0.33 / 0.76 | 4.33 | 采用 |
| mlx-qwen3-asr 8bit | 0.31 / 0.79 | 3.39–3.72 | 自带的重复检测把 ペラペラ… 之后的半句真话截掉了 |
| 两库 4bit | 0.23–0.26 / 0.58 | 2.9–3.5 | 39–41 段与 8bit 不同（型→形、素早さ→素顔 等），弃 |

主题 / 关键词当提示词（两库都支持）：没有纠正已知错误（撮る→取る、すごさ→素早さ），个别处反而改错，所以不传。没有预热时第一句 0.90 s（预热后约 0.55 s）。bf16 没测。

### 本地翻译（PLaMo 3 Translate 2B，默认不选）

设置「翻译与建议回复」里，翻译开着时可选「云端模型」（默认，即下面选的 DeepSeek / Claude）或「PLaMo 3 2B」（标「本地」）。偏好 `translator:"plamo"`。建议回复仍走原来的模型（对话文字会发给它），只是请求带 `skipZh`，它返回的中文一律不用。

- **安装一次**：`local-mt/setup.sh` 把环境和模型 `pfnet/plamo-3-translate-2b-MLX-4bit@b37bcfc` 放进 `data/local-mt/`（git 忽略，约 2.8 GB；`bench-local/` 里下过就克隆）。模型自带代码（`trust_remote_code`），所以版本写死，运行时离线。许可证是 PLaMo Community License，设置里显示「Built with PLaMo」。
- **进程**（`local-mt/worker.py`，`apps/api/src/local-mt/`）：和本地识别共用 `local-worker.ts`（stdin / stdout、不开端口、持有者、20 秒宽限、重启一次、无孤儿）。页面在「内存」里载入后，只在「对方翻译选了它、翻译开着、识别服务不自带中文」或「代我说日语开着且翻译模型选了它」时保持 `/api/local-mt/ws`，请求和逐字结果也走这条连接。载入后翻两句预热才报就绪。
- **提示**：官方聊天模板，ja→zh-hans，温度 0；之前的（原文, 自己的译文）作历史，`h8c`：涨到 15 对，第 16 对时一次丢掉最旧的 8 对，提示词前缀不变，KV 缓存跨句复用；通话主题原样作 `context`（和基准一样），不传术语表。历史在后端，按「页面 + 对话轮次」分开，开始通话和重新开始都清空。
- **顺序**：一次一句，按请求顺序；载入中的请求排队。和识别是两个进程，翻译积压不挡识别。
- **页面**（`lib/local-translator.ts`、`lib/conversation.ts`）：对方一句定稿（或手动输入）立刻翻译，不等停顿；中文边生成边显示（`zhMs` 是定稿到译完）。失败或没就绪出错时日语照常显示，下面写「翻译失败：…」，不改用云端。我自己麦克风的句子和以前一样不翻译。停止录音后才译完的句子不进这次的转写（和云端翻译一样）。

#### 识别和翻译排队（`serialLocal`，默认关）

实测本地翻译单独跑一句 0.2–1 s，通话中却要 2–3 s：本地识别（Qwen3-ASR）和本地翻译（PLaMo）两个 MLX 进程同时用 GPU，互相拖慢。开关「识别和翻译排队」（对方翻译组，随 `begin` 配置发来，停止时恢复关）让两个进程共用一把锁（`gpu-gate.ts`）：任一时刻最多一个在跑一句。锁空出来时两边都有活，先给翻译（刚识别出的句子先译完，再识别下一句）。每句结束（结果、出错、超时被杀、进程退出、停止）都恰好释放一次。只在识别用本地 Qwen3-ASR 且翻译用本地 PLaMo 时可开；关着时行为和以前完全一样。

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
- 预热时后端照常读 PCM、跑增益和说话检测，但不发送、不录音。文本消息 `begin`（或 `begin:{topic, keyterms, provider, translate}`）之后才开始发送并写一个新录音、并按选中的服务商启动识别；页面的回合和模型答案用 `entry:{json}` 补进转写；`stop` 结束录音但保持预热，下一次「开始」同样立刻生效。`agc:1|0` 实时切换自动放大。查询参数：`source`、`serial`、`agc`、`record=1`（连上就开始，脚本和冷启动测量用）。
- 转写消息（识别开着时）：`stt_status`、`stt_error`、`partial`、`final{entry}`、`entry_update`。状态消息：`status { state: starting | streaming | reconnecting | stopped, recording, sessionId? }`；`levels`（每 250 ms：原始 / 放大后 RMS 与峰值、增益、`speaking`，只在录音时发）；`stats`（每秒：字节、速率、断流、重连）；`recorded`（录音存好并裁剪后的摘要）；`error`、`log`。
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
- API：`GET /api/sessions`、`GET /api/sessions/:id`、`GET /api/sessions/:id/transcript`（每行一个回合）、`GET /api/sessions/:id/audio`（支持 Range；`?download=1` 下载）、`DELETE /api/sessions/:id`（录音中 409）。id 严格匹配时间戳格式，防路径穿越。浏览器请求的 Origin 必须是本机或同源。

## 断线重连与手机状态

- `DeviceWatcher` 长期运行一个 `adb track-devices -l`（退出了 1 秒后重启），解析长度前缀帧，维护设备状态；model / Android 版本每台新手机只读一次。变化通过 `GET /api/devices/events`（SSE）推给页面，页面另外每 5 秒轮询 `/api/devices` 并在标签页重新可见时刷新；手动刷新按钮保留（`?refresh=1` 直接问 adb）。
- `ResilientCapture` 包着 `AndroidCapture`：手机从 watcher 看不到 / 变成 offline 时立刻停掉当前采集，等 watcher 报告手机回来，再用新的 scid 重新采集同一来源，直到用户停止。socket 意外结束同样重来。停不掉的东西（手机离线时 `forward --remove`、`pkill`）记下来，手机回来后补做。
- **手机断开自动停止录音**（手机 USB 模式，Mac 模式不变）：后端的重连逻辑不变（socket 意外结束而手机还在时照旧重连）。但页面（`hooks/use-phone-loss-stop.ts`、`lib/phone-loss.ts`）在录音中看到开始录音时用的那台手机从设备列表里消失或变成 offline / unauthorized，且 3 秒内（`PHONE_LOSS_GRACE_MS`，用来忽略 adb 抖动）没回来，就调用和「停止」按钮同一个 `capture.stop`：保存、裁剪、存对话、释放本地 worker、停掉代我说注入和麦克风送进通话，全都和手动停止一样。状态区出一条「手机已断开，已自动停止录音」（`PhoneLostNotice`，可关闭，下次开始录音时自动消失）。手机回来后照旧预热，但不会自己开始录音。设备列表还没加载或取不到时不算断开。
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

`apps/web`：App（页面）、`hooks/use-capture`（链路、预热状态与各消费者）、`hooks/use-devices`（SSE + 轮询）、`hooks/use-sessions`、`lib/capture-client`（WebSocket 链路与监听播放）、`components/status-panel`（大状态与说话指示，在详情里）、`components/sessions-list`、`public/pcm-worklet.js`（监听播放）。主界面没有来源选择，布局见「页面」里的「布局」。设置在 `/settings`（`components/settings-page`、`key-row`；`hooks/use-pathname` 用 `history.pushState` + `popstate` 切换，没有路由库），App 一直挂着 `useCapture` 等，只是切换哪个视图可见（主视图用 `hidden`），所以进出设置不会断手机链路；识别服务定义在 `lib/recognizers.ts`（含旧 `scheme` 的迁移），模型选项和 `DEEPSEEK_KEY` 在 `lib/reply-providers.ts`，申请指引在 `lib/key-guides.ts`。

## 语音识别（`apps/api/src/stt/`、`stt-session.ts`）

- **接口**（`stt/types.ts`）：`start(options, emit, settings) → { push(pcm16k), stop(), reconnects }`；事件 `partial / final{segmentId, text, startMs, endMs, timing} / timing / translation / status / reconnect / notice / error{fatal}`。`startMs/endMs` 是从「开始」起的毫秒（发给服务商的样本数），所以和录音在同一条时间线上；写进 `transcript.jsonl` 时减去裁剪偏移。
- **基类**（`base-adapter.ts`）：一条 WebSocket 一直开着；音频切成 100 ms 块，服务商还没就绪时排队（最多 30 秒）；握手被拒（401/403 等致命，429/5xx 重试）、断线、服务商报错按「致命 / 重试 / 只显示」处理，退避 0.5 s 起至 5 s，连续 8 次失败放弃；到服务商的会话时限（ElevenLabs 10 分钟，在一句话刚结束时换）先让旧连接收尾再开新连接，时间线接着走，不算重连。错误原文一律上报，页面显示。
- **ElevenLabs**（`elevenlabs.ts`，<https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime>）：`wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v2_realtime&audio_format=pcm_16000&language_code=ja&commit_strategy=vad&include_timestamps=true&vad_silence_threshold_secs=0.6`，`xi-api-key` 头，关键词是重复的 `keyterms=` 参数（≤ 50 个、每个 ≤ 20 字，超出的丢掉并提示）。`session_started` 后发 `{message_type:"input_audio_chunk", audio_base_64, commit:false, sample_rate:16000}`；`partial_transcript` → 灰字，`committed_transcript` → 定稿（先到先用），`committed_transcript_with_timestamps` 给词级时间补成准确的 `startMs/endMs`（和同文本的定稿合并，不重复）；`auth_error / quota_exceeded / unaccepted_terms / invalid_request` 致命，`rate_limited` 退避重试，`session_time_limit_exceeded` 静默换连接。停止时发一个 `commit:true`。
- **Soniox**（`soniox.ts`，<https://docs.soniox.com/stt/api-reference/websocket-api>、`/stt/rt/endpoint-detection`、`/stt/rt/real-time-translation`、`/stt/concepts/context>）：`wss://stt-rt.soniox.com/transcribe-websocket`，`Authorization: Bearer`；第一条是配置 JSON（`model:"stt-rt-v6"`、`audio_format:"s16le"`、16000、1 声道、`language_hints:["ja"]`、`enable_endpoint_detection`、`max_endpoint_delay_ms:800`、`context:{text, terms}`，开了翻译再加 `translation:{type:"one_way", target_language:"zh"}`），之后是二进制音频，结束发空文本帧并等 `finished`。非 final token 是灰字，final token 累积，`<end>` 时发出一句（token 自带 `start_ms/end_ms`）。翻译 token 按到达顺序归到前一句（文档说两路不保证对齐，所以是尽力而为）。`413` 静默换连接，`401/402/403/400` 致命，`408/429/5xx` 重试。
- **SttSession**（`stt-session.ts`）：每次录音一个。把放大后的 48 kHz 帧降到 16 kHz 送给服务商；把事件变成回合（`TranscriptEntry`）发给页面；`出字` = 这一句的第一个 partial 相对我们自己的说话检测（`SpeechTracker`）的开始，`定稿` = final 相对我们检测到的说话结束（`utterance-metrics.ts`，实时界面和基准用同一个函数）；页面发来的回合和模型答案（`entry:{json}`）也并进来。
- **密钥**（`secrets.ts`）：从 `.env.local` 读，文件一变就重读，没有再退到环境变量；不进日志、不发给页面。`GET /api/stt/providers` 只回「已配置 / 未配置」。`POST /api/secrets {name, value}` 把三个 key 之一写进 `.env.local`（名字白名单；值去首尾空白、1–500 字符、不含空白 / `#` / 引号；换掉原来的那一行或追加，保留其余行和注释，临时文件 + rename 原子写，权限 0600；同源检查与其他 `/api/*` 一样），返回 `{ok:true}`，不回显值；读取方下次读文件时看到新值，不用重启。

## 假名（`apps/api/src/kana/`，全部由代码计算）

1. **分析器**：`lindera-wasm-nodejs-unidic`（lindera 的 WebAssembly 版，内嵌 UniDic，格栅 + 连接成本，纯 Node；选它而不是 kuromoji 是因为 kuromoji 只带 IPADIC，今日 / 一日中 这类要看上下文的读音差）。词典给的是原形读音，活用形用「词干读音 + 文本里的送り仮名」还原（言っ → いっ），汉字独立的不规则活用（来）用发音形。
2. **数字与量词**（`numbers.ts`）：表驱动，覆盖 円 時 分 秒 日 月 年 人 名 様 個 回 階 枚 台 件 軒 本 杯 匹 泊 歳 冊 足 缶 倍 割 番 号 丁目 つ ％ 与单位（kg km cm …），含 3,500 / 十七時半 / 17:30 / 03-1234-5678 / 一万二千 等写法和音变（いっぽん さんぼん ろっぽん はっぷん じゅっぷん ひとり ふたり よにん ついたち はつか よじ しちじ くじ さんぜんごひゃくえん …）。`何` + 量词读 なん。数字写法完全由它读，分析器不参与。
3. **用户词典**（`user-dict.tsv`）：店铺电话词汇与固定说法（予約金 少々 恐れ入りますが 承知いたしました …），最长匹配，盖过分析器。
4. **多音词表**（`heteronyms.tsv`）：词 → 所有合法读音。只在它正好是分析器切出来的一个词（或表里列为一个词的几个相邻词）时才生效，绝不切开分析器给出的更长的词（土曜日 / 午後 / 時間 / 先生 / 営業中 … 有回归测试）。凡是出现在表里、又没有被数字规则或用户词典定下来的词，显示分析器的读音并标记（点状下划线，点开看其他读法）。1日 / 7人 / 十分 这类数字规则里本身有歧义的也标记。去掉了几乎总是读一种音的单字（気 国 地 声 味 …），免得标记太多没人看。
   - **分析器读音的两处修正**（`analyzer.ts`）：活用词的读音由词典读音（トオリコス）的词干加文本里的送り仮名重建，词干含假名也行（通り越し → とおりこし）；重建不了才退回发音形（トーリ → とうり，お段长音会写成う）。接在名字或词后、紧跟片假名的「鬼」（鬼リスペクト）被词典当成后缀き，改读おに；殺人鬼 这类后面不是片假名的不动。
   - **按原形匹配的动词 / 形容词**（`heteronym-lemmas.tsv`，空く 開く 開ける 辛い 入る 入れる 上る）：活用形也命中，其他读法由「词干读音 + 文本里的送り仮名」推出（空い → あい / すい）。
   - **词尾的「日」**（誕生日 営业日 …）分析器会切成「名词 + 日」并读成 ひ，规则改读 び 并标记（其他读法 にち / じつ / ひ）；七个曜日、何曜日、誕生日、記念日 在用户词典里直接定死。
   - 接尾辞默认不进多音词表，只有 `行き`（東京行き：いき / ゆき）例外。
5. **未知词**：分析器没有读音（含拉丁字母词）原样显示并标「读音未知」，不猜。
6. 整句一起分析，数字和词典命中只在结果上覆盖，不切断上下文。输出 `Reading { chunks[{t,k,source,mark?,alts?,space?}], kana }`；假名行按词分隔（助词单独，助动词跟动词，标点跟前一词）。
- **金标准**：`apps/api/test/fixtures/kana-gold.tsv`（124 句店铺电话常见句，逐句手写读音）。测试要求：数字读法 100%；每一处读错的句子都带标记（没有未标记的错读）；总体精确率 > 90%。当前：124 句里 120 句完全正确（96.8%），14.5% 的句子带标记；分析器单独 66/124（53.2%）。
- **留出集**：`kana-holdout.tsv`（82 句，单独写成，写的时候没看用户词典和多音词表；星期、日期、地址方位、空く / 開く / 入る、脚 台 枚 本 杯 名 組）。不许把这些句子加进用户词典；读错的要靠规则、量词表或词典里的通用词条修。测试同样要求没有未标记的错读，精确率 > 85%。当前：82 句里 75 句完全正确（91.5%），34.1% 的句子带标记（剩下的 7 句都是空き / 開い / 入れ / 辛い 这类真有选择的，都已标记）。

## 回复建议（`apps/api/src/reply/`）

- 一次用户操作一次模型调用：对方一句定稿，或「我想说…」一条输入。输入 = 主题（读的是发请求那一刻页面上的最新文字，通话中改了就从下一次起生效）、关键词、最近 6 轮（对方的话 + 已建议的回复，总长受限）、这一句。
- `prompt.ts`：系统提示（中文）说明用户是初学者、主题是唯一事实依据、难度规则（默认「最简单」N5：≤ 2 句、每句约 ≤ 20 假名、です/ます、不用条件/使役/被动；「简单」N4）、把简略中文补全成完整意思（结尾问号 = 要问对方）、多音词表里的词和不能确定读音唯一的汉字词写成平假名、数字只在时间/金额/人数/个数/日期里用；带 9 个少样本例子。`their_zh` 是对方原话的逐句忠实翻译（不概括、不评论、不遗漏，语气照原样）。输出 JSON：`their_zh / intent_zh / reply_ja（≤ 40 字符）/ reply_zh / note_zh`。
- `deepseek.ts`：`POST https://api.deepseek.com/chat/completions`，`deepseek-flash`，`thinking:{type:"disabled"}`（文档说默认开着思考）、`response_format:{type:"json_object"}`、`max_tokens:500`、20 秒超时，不流式（JSON 要完整才有用）；401/402/429/5xx 原文显示（<https://api-docs.deepseek.com/quick_start/error_codes>）；空内容、被截断、不是 JSON 都报错，**不重试**。
- 两种模式（请求体 `mode: "reply" | "translate"`，默认 reply；`/api/reply`、`/api/reply/prompt`、`/api/reply/finalize` 都认）：`translate` 用单独的小系统提示和只有 `their_zh` 的 schema（逐句忠实翻译，规则与上面同一条），结果里没有 `reply`；目标是用户自己的意图时忽略 translate，仍出回复。页面：`lib/model-use.ts` 的 `automaticMode` 按「建议回复」「翻译（模型）」和识别服务是否出中文选模式（`conversation.ts` 记在 `pendingMode`），都不要时不调用，翻译用时记 `zhMs`；只要回复时 reply 请求带 `target.skipZh`，提示词让模型把 `their_zh` 留空（`snapshot.translating` 标出模型在翻译的句子，只有它们显示「翻译中…」）；`modelUse` 给状态行和设置页用；识别关时 `begin` 不带 provider，`SttSession` 不连任何服务但仍收页面的条目。
- `answer.ts`：解析与校验（缺字段报错）、去掉模型写进日语里的空格、假名由 `readJapanese` 算；`reply_ja` 里残留的多音词汉字（今日）按多音词显示并标记；假名超过 50 字标「偏长」。
- 路由：`POST /api/reply`（DeepSeek，后端调用）、`POST /api/reply/prompt`（给页面拿提示去调 OS 的 Claude）、`POST /api/reply/finalize`（校验 + 读音 + 标记，OS Claude 的答案也走这里）、`GET /api/reply/status`。
- 页面 `lib/conversation.ts`：同时最多 2 个调用；`disabled / not_configured / unauthorized` 等「整体不可用」只在回复面板提示一次并停止自动调用（「重新生成」解除），其他失败（`busy / timeout / bad_output / failed`）原文显示在那一句上、不影响后面的句子。
- 等对方停顿再建议回复（`conversation.ts`）：识别服务按句出 final，但对方常常还在继续说，逐句调用会只回应半段话。自动模式为 reply 时，对方的 final 不立刻调用，而是进入等待：计时 `replyPauseMs`（设置里「对方停顿多久后给建议」，默认 1.5 秒，每次启动计时时读取），对方再有非空 partial 或新 final 就重新计时；到点只对最后一句请求一次回复，请求的 `target.earlier` 带上这次等待里更早的对方原话，`buildUserPrompt` 渲染成「对方刚连续说了：「…」「…」」，让回复针对整段话。被新句顶替的句子若需要模型出中文（模型翻译、识别服务没给），立刻单独发一次 translate 调用；用户自己的麦克风出现 partial 或 final 就取消等待（该句仍补中文）。translate 模式、手动输入的对方话、「我想说」和「重新生成」不等待。`snapshot.awaitingPauseFor` 让回复面板显示「等对方说完…」；计时器可注入（`setTimer / clearTimer`），`reset()` 清掉。
- 重新开始对话（对话面板标题栏的 ↺，点一下变「确认重新开始」，3 秒内再点才执行；录音中和对话为空时禁用）：调 `conversation.reset()`，清掉所有对话、回复状态、等待计时，`epoch` 加一（开场白卡片据此把已读标记清空），下一句对方的话按新电话的第一句处理（没有用户回合，开场白会再随回复请求发出）。`reset()` 时还在路上的模型回复靠 `epoch` 丢弃，不会写进新对话，也不会发给后端录音。不动主题、整理结果、开场白、预习、设置和录音；对话本身不存本地，后端不保存回复历史（历史由页面随请求发送）。

## 页面（第 2 批）

### 开关面板（所有运行时开关的唯一位置）

`components/switch-panel`、`switch-rows`：主界面所有运行时开关和日常的选择都在这一个面板里，分组按管线顺序（带总开关的组，总开关关着时只剩这一行，下面的选择、子开关、状态行和提示都不显示，不是灰着；录音中不能改而灰着的行照旧显示）：通话方式（手机 / Mac 上的 app，选 Mac 后多出「对方声音来自」）、采集（自动放大、监听）、对方识别（识别开关、识别服务下拉按「同传（识别同时出中文）」「非同传（只识别，中文由翻译环节出）」分组，Soniox 开着同时翻译算同传，选项旁有 key / 本地引擎的状态点，没就绪时下面写原因；对方「没说话时不上传」）、我的识别（我的麦克风、识别方式、「没说话时不上传」）、对方翻译（翻译开关；来源：同传自带 / 云端模型 / 本地 PLaMo，同传时只剩前者；本地 PLaMo 的状态）、建议回复（开关、回复模型 DeepSeek / Claude、回复难度 N5 / N4）、代我说日语（总开关「启用」，关着时只有这一行，连「试一句」和状态行都不显示；开着时有自己的「翻译模型」DeepSeek / Claude / 本地 PLaMo，和回复模型各选各的）。**建议回复和代我说日语的「启用」互斥**（`lib/reply-modes`）：开一个就关掉另一个；偏好里两个都是开时（旧数据）留代我说、关建议回复；两个都可以关。回复模型还管「对方翻译」的云端模型来源，所以建议回复关着、翻译来源是云端模型时，回复模型作为「云端模型」一行出现在对方翻译组里。对方翻译组、建议回复组、代我说组各只在自己的功能开着时出现自己的面板、实验（普通电话；Mac 模式下换成「虚拟麦克风」组）。没做成开关的：保存录音（录音文件、转写与统计是同一条存储链，关掉要改录音列表和回放）、假名注音（假名只是模型回复、开场白和预习单词的显示，没有独立的一步）。行高 32px，标签在左、控件靠右，组标题小而灰；录音中不能改的行灰着，提示写在 tooltip，面板顶上多一句总说明。桌面（≥1024px、没固定对话）是 dockview 右边宽 20rem 的卡片，内部滚动，默认折叠成窄条（可用面板标题上的按钮或顶栏「开关」按钮展开，状态记在偏好 `switchPanelOpen`，展开过就记住）；手机是顶栏「开关」按钮打开的全屏对话框。顶栏和设置页不再放任何开关或日常选择（设置只留 key、模型名、思考强度、停顿时间、麦克风设备），值仍是 App 里同一份状态和偏好。

### 布局

主界面正好一屏高（`call-layout`：`h-dvh overflow-hidden`），页面不滚动，只有区块内部滚动，宽度铺满。`useDesktop`（≥1024px 的 `matchMedia`）决定桌面或手机布局，两种布局只渲染其一；手机和固定对话时 `main` 里是固定布局，桌面的 dock 见下面。

- **顶栏**（`call-header`，一行，窄了才换行）：标题、手机（`PhoneBadge`，多台时下拉）、开始；通话中换成状态点 / 字 + 已录时长 + 细电平条 + 停止；「开关」按钮（桌面折叠 / 展开右侧开关面板，手机打开全屏开关面板）；识别与模型状态（`StatusLine`，≥1280px 在顶栏，其余宽度在详情里）；「详情」「录音」「设置」。手机没就绪、scrcpy 不可用、Android 太旧（`PhoneAlerts`）、采集错误（`CaptureErrorAlert`）、监听失败是顶栏下面的细提示行。
- **详情**（`details-dialog`，对话框）：大状态、识别 / 模型状态、电平与波形、统计、日志（`MetersCard`）。主界面不再放这些。
- **桌面主区（可自己摆放）**：≥1024px 且没固定对话时，面板放在 dockview（`dockview-react` 8.11，`components/dock-area`）里：对话、常用句、通话主题、开场白、预习单词五个常在，建议回复只在「建议回复」开着时有（关着就没有这个面板，不是「已关闭」一行；开关一变，`syncReplyPanel` 加上或移除，别的面板的摆放不动，重新出现时回到默认位置：宽屏在常用句之上，窄屏在标签页组之上；没有它时默认布局里常用句占它的列、窄屏的标签页组占右栏）；顶栏固定，不能拖。每个面板是一张带边框的卡，标题就是 dockview 的标签头（紧凑一行，也是拖动把手）：拖到另一面板的上下左右边就分栏，拖到中间就并成标签页，拖分隔线改大小；没有关闭按钮、不能浮出或弹出窗口，所以面板不会丢。面板内容仍是原来的组件（`conversation-panel`、`reply-panel`、`PhrasesCard` 等），通过 `hooks/use-docked`（`DockedContext`）知道自己在面板里：去掉自己的卡片边框和重复的标题（对话、建议回复、通话主题、常用句、开场白、预习单词的小标题和折叠头），保留各自的操作行（对话的通道状态 / 重新开始 / 固定、通话主题的编辑、常用句、开场白、预习单词各自的「清除」），所以不用 dockview 的头部操作区。折叠卡在面板里不折叠（面板大小自己调）。没有内容的面板（没有开场白、常用句、预习）仍留在布局里，显示一句灰字说明，不隐藏，所以它的位置不会丢。面板内容用 context 传给 dockview（`DockNodes`），面板在分组之间移动时 React 不重新挂载（试过：拖动后「我想说」里没发出的字还在）。
- **默认布局与记忆**：没摆放过时，≥1280px 是三列「对话 | 建议回复 在 常用句 之上 | 通话主题、开场白、预习单词 自上而下」（宽度 1.1 : 0.9 : 1，右列高度约 40 / 35 / 25%），1024–1279px 是两列「对话 | 建议回复 在 一组标签页（通话主题、常用句、开场白、预习单词）之上」（右栏 400px）。用户摆放过（在面板区按下过鼠标之后的布局变化，防抖 250ms）才把 `toJSON()` 存进偏好 `dockLayout`，没摆放过就不存，所以默认布局跟着窗口宽度走；之后任何宽度都用存下来的布局。读取时 `parseDockLayout`（`lib/dock-layout`）要求五个常在面板各出现一次、建议回复至多一次（面板表和分组一致）、没有浮动 / 弹出分组，否则当作没存过；`fromJSON` 抛错或面板数不对也退回默认。旧的 `columnSizes` 直接忽略（下次保存偏好时丢掉）。顶栏右边的「恢复默认布局」（`LayoutDashboard` 图标，桌面才有，不用确认）清掉存下的布局并重建默认。`lib/dock-layout.test.ts` 覆盖校验与回退。
- **固定对话与手机时没有 dock**：固定后 dock 整个卸载，换成原来的固定布局（对话 + 建议回复 + 常用句），取消固定时 dock 按偏好里的布局重建，所以布局不丢。因为对话面板会被重建，「我想说」「输入对方说的日语」两个输入框的草稿提到 `App`（`ConversationPanel` 的 `drafts`），不受影响。手机（<1024px）仍是下面的固定单列。
- **主题**：`dock.css` 把 dockview 的 `dockview-theme-light-spaced` 变量改成应用自己的 token（卡片底色、边框、圆角、主色拖放提示），分组之间留 0.5rem 间隙，明暗主题跟着应用走。
- **`?nocapture=1`**：页面照常渲染，但不打开手机音频链路（`lib/capture-flag`，`use-capture` 跳过建立链路），给无头截图用，避免抢走用户真实页面的手机音频；此时按「开始」不会有效果。
- **手机**：单列同样一屏高：通话背景、常用句与预习单词（最高 32svh，内部滚动，常用句在通话背景后面）、对话列表占满中间、建议回复停靠在列表下面（最高 40svh，救场用语一排可横滑）、「我想说」。
- **录音**列表在 `/recordings`（`recordings-page`，顶栏「录音」打开，同设置页的返回方式），功能不变。
- **固定对话**：对话区标题行的图钉按钮（偏好 `conversationPinned`，存 localStorage，`savedPinned`）。固定后整屏只剩一条细顶栏（已录时长、停止、「取消固定」）加对话：桌面左边列表右边建议回复（按内容高度，贴在列顶），下面是常用句（占剩下的高度、内部滚动），手机列表 + 停靠的建议回复 + 输入。Esc 不取消。列表停在底部时跟随最新（列表尺寸变化时也跟随），往上翻了不拉回并出现「回到最新」。


**通话背景**：本次通话主题和关键词在对话区里（`components/call-context`），主题有两种状态：编辑（`topic-field`：默认 6 行，随内容长到 16 行后滚动，通话中 3 行；「整理」「完成」在标题行）和阅读。主题为空时一定是编辑，有内容时默认阅读（`lib/topic-outline.ts` 的 `topicMode(editing, topic)`，`editing` 由 App 持有，开始通话时清掉），「用这个」之后自动回到阅读，「编辑」回到编辑，通话中也一样，改动 0.6 秒后用 ws 消息 `topic:<json 字符串>` 告诉后端，`SessionRecorder.updateTopic` 重写 `session.json`，所以保存的录音记最新的主题。阅读视图（`components/topic-outline`）把整理后的格式（小标题行 + 「- 」条目）解析成大纲（`parseTopicOutline`，纯函数），按通话中的用处排序：想问的问题、我的信息、要办的事、要求与底线、其他，未知小标题排在后面，没有这种格式的自由文本显示成最多 4 行的段落加「展开」。「想问的问题」每条可以点一下打勾（划线变灰），勾选按问题原文记在 localStorage（`lib/question-checks`、`hooks/use-question-checks`），改了的问题自然没有勾，开始新一通通话时清空，有勾时标题行出现「重置」；勾只给用户自己看，不发给模型。整理后原文还在时（直到再改主题），阅读视图底下有折叠的「原文」和「撤销整理」。关键词（`components/keyterms-row`）有内容时是一行小标签加铅笔，没有时只是一个「+ 关键词」，点开才出现输入框（回车、Esc 或失焦收回）；关键词旁有「关键词怎么填」按钮（`keyterms-help`，对话框，手机和桌面都能用）：说明是什么、怎么写、各识别服务怎么用（当前识别服务高亮，数据取自各适配器：ElevenLabs 每个最多 20 字、最多 50 个，超出的丢弃；Soniox 发 terms 和主题）。选 ElevenLabs 时，被丢弃的词会列在关键词下面（`api/src/stt/keyterm-limits.ts`，后端和页面共用）。

**主题整理**：主题输入框旁的「整理」（有文字才可点）让设置里选的模型调用一次，把随手写的主题整理成分小标题的要点（要办的事 / 我的信息 / 要求与底线 / 想问的问题 / 其他，只列有内容的）。后端 `POST /api/reply/tidy`（DeepSeek；`reply/tidy.ts` 构造提示：不增加原文没有的事实、不丢信息、人名数字原样、只改顺序归类措辞；返回 `{tidy}`，代码只校验非空）；OS 的 Claude 走 `/api/reply/tidy/prompt` + 页面调用 + `/api/reply/tidy/finalize`，和回复同一套。页面里 `lib/topic-tidy.ts`（`TopicTidy`）管流程：整理中（可取消，取消后迟到的结果丢弃）→ 结果一到就直接替换主题（没有「用这个 / 取消」的确认步骤；之后同普通编辑一样同步给后端，对下一次回复生效），阅读视图按排版显示整理后的内容，替换前的主题留作「原文」，折叠在阅读视图下方，旁边是「撤销整理」（恢复替换前的主题）。原文跟主题一起存进 localStorage 的偏好（`tidyOriginal`），刷新后「原文」和「撤销整理」还在；用户手动改主题（`topicEdited`）或撤销后清掉。整理后里有原文没有的数字时（`reply/tidy-numbers.ts` 前后端共用），阅读视图上方出现一行琥珀色提示「整理结果里有原文没有的数字：…，请核对」和「知道了」，只显示一次（不存盘），可展开「原文」对照，不拒绝结果。失败（没 key、402、网络）用和回复相同的中文提示显示在输入框下面。通话中点「编辑」后同样可用。

**通话主题的「清空」**：通话主题的操作行（编辑状态在「整理」旁，阅读状态在「编辑」旁；有主题、原文、开场白、常用句或单词任一项时才出现）两次点击确认（第一次变「确认清空」，3 秒后恢复；`components/confirm-button`）。清掉主题文字（照常同步给后端）、`tidyOriginal`（原文和撤销整理）、问题打勾（`clearChecked`）、开场白、常用句、预习单词（`TopicTidy.clearAll`）；关键词不动。整理进行中按钮是灰的（先取消整理），`clearAll` 本身也会中止还在跑的整理。清空后偏好随状态保存，刷新后仍是空的。

**预习**：同一次整理调用（不多一次模型调用）还返回 `prep`：8–12 个单词 `{ja, zh}` 和 5–8 句常用短句 `{ja, zh, when_zh}`，难度规则复用回复的 `LEVELS`（设置里的 n5 / n4，两条路径都把 `difficulty` 带上），读音有歧义的词同回复一样写平假名。提示词里「不增加原文没有的内容」只约束 `tidy`，`prep` 是建议，可含もしもし之类的固定说法。`finalizeTidy` 在服务端用 `readingOf` 给每条 `ja` 加读音（和回复同一个读音器），缺 `prep` 或格式不对时 `prep` 为空，整理照常。页面里 `TopicTidy` 在结果到达时就保存 `prep`（与撤销整理无关，新整理替换旧的，失败或取消保持原样），同时存进 localStorage 的偏好（`prep`），刷新后还在，各卡片的「清除」可删。它只用于显示（`components/prep-card.tsx`，两张卡片共用样式）：`PhrasesCard`「常用句」（句数 + 折叠箭头，注音日语带中文和何时用，始终默认展开）放在建议回复下面，通话中读出来用；`WordsCard`「预习单词」（词数 + 折叠箭头 + 「清除」，单词用注音排成两列）放在通话背景下面，通话中默认收起，用户可展开。常用句、开场白、预习单词各有自己的「清除」（在各自面板的操作行 / 卡片头，手机和固定对话里同样），只清自己那一项和对应的偏好（`TopicTidy.clearPhrases / clearOpening / clearWords`；开场白的已读标记随之重置），那一项没有内容时不显示按钮。常用句 / 单词都清空后 `prep` 为空。没有常用句时常用句卡片不显示，没有单词时单词卡片不显示。手机上两张卡片都在顶部通话背景区域里，顺序是通话背景、开场白、常用句、预习单词。`prep` 永远不进 `ReplyInput` / `ConversationContext`，不发给回复模型（有测试）。

**开场白**：同一次整理调用还可返回可选的 `opening`（`{sentences: [{ja, zh}], note_zh?}`，3–6 句短句，不受回复「最多 2 句」限制但用词遵守难度）：问询、跟进已办的事、说明问题这类需要先向对方交代情况的电话才写，预约这类一句话说得清的整项省略。顺序是我是谁（只用主题里有的事实，没有名字写「〇〇」并在 note_zh 提醒）、背景（主题里的地点、做过的事、日期、金额）、目的；具体问题留给之后。`finalizeOpening` 给每句加读音，格式不对就当没有。页面里 `TopicTidy` 随结果保存 `opening`（新整理替换，没有就清掉；「撤销整理」清掉；各自的「清除」和改主题不清），存进偏好（`opening`，`savedOpening` 校验），折叠状态存偏好 `openingCollapsed`。`components/opening-card`「开场白」卡片常驻：放在通话主题下面（开场念过之后多半不再需要，所以不占最显眼的位置，建议回复在最上）：桌面是 dock 里的独立面板（默认在右列主题下面，位置用户可改），手机在顶部背景卡片里主题之后（不把对话往下挤）；固定对话时和主题一样不显示；一句一行，大字注音日语加小字中文，点一句标为已读（变淡，开始新一通通话时重置），note 在最下面；折叠成一行只显示第一句。开场白以 `opening`（日语拼接）进 `ReplyInput`，只在用户还没说过话时带上，回复提示词的开场阶段用它（可按对方刚说的裁短，`reply_ja` 可到 200 字符）。`prep` 仍不进回复模型，开场白是例外。

建议回复面板只在「建议回复」开着时存在（桌面是 dock 面板，手机是对话下面的一块，固定对话时是右栏的一块；关着就没有，也没有救场卡），内容：超大假名、带注音的日语、中文、理解为…、提示、偏长、重新生成，和四张救场卡。每句对话有时间、手动标记、出字 / 定稿 / 翻译 / 回复用时、日语、大号假名、中文，灰色的正在说的一句。旧录音里的「说明」条目（`kind: "note"`）仍能在文字记录里看到。

**录音列表**：只直接显示最近 3 段，其余在「还有 N 段录音」后面（默认收起，不记忆）；每行一行元信息（时间、时长、来源、重连、状态）加播放器和下载 / 删除，每条可展开文字记录。

## 基准

- `pnpm --filter api bench -- <a.wav> | --dir <文件夹> | --session <id>`：按真实速度（`--speed` 可加快，延迟只能互相比）把 WAV 喂给每家已配置的服务商，输出表格与 JSON：出字 / 定稿延迟 p50 / p90（说话边界来自我们自己的检测，对文件逐帧算）、CER 与假名 CER（NFKC 归一、去标点空格，假名 CER 用同一个读音代码，汉字 / 假名写法差异不计）、定稿数 / 说话段数、重连与错误。参考文本：同名 `.ref.txt`（一行一句）或 `--ref lines.json`。
- `pnpm --filter api reply-bench -- [--runs 5]`：同样 5 条真实提示（含「包间?」「晚10分」「2人 7点」）各跑 N 次，打印 p50 / p95 与回复。


## 测试

- 后端 Vitest：增益（目标、慢升、+40 上限、底噪不放大、突发不削波）、说话检测与裁剪、三抽一降采样、录音存储（裁剪、无声音、崩溃恢复、删除）与 HTTP 接口（Range、409、404）、`adb track-devices` 帧解析与设备状态、`ResilientCapture`（掉线重连、静音不重连、拒绝不重试、遗留清理）、下混与切帧、`adb devices -l` 解析、scrcpy 参数与流头、Origin、以及用假 adb 与假 scrcpy socket 跑完整条 `AndroidCapture`（含跳过 push、重试、报错原文、清理）。
- 后端新增：三家适配器（对本地假 WebSocket 服务器回放各家文档里的消息序列：partial → final、错误、会话到期重连、握手 401 / 429）、`SttSession`（事件 → 回合、延迟、未配置）、录音里的转写持久化（含裁剪偏移）、读音（数字表 170 例 100%、金标准、多音词标记）、说话区间与延迟、CER / 重采样、提示构造（主题、历史裁剪、难度、简略输入）、答案校验、DeepSeek 调用（对假 fetch）、回复路由。
- 前端 Vitest：电平、波形、格式化、对话状态（手动输入端到端、大模型关闭的 503、各类失败、并发上限）。
- 整合：`node apps/api/scripts/fake-phone-e2e.cjs`（在 apps/api 下运行）用假 adb（`track-devices`、offline、absent）和假 scrcpy socket 跑真实后端：预热、开始、手机掉线、回来、再消失再回来，检查重连状态、出帧与清理调用。
- 链路：`node apps/api/scripts/check-stream.mjs <port> test-tone 4`（`MODE=cold` 测冷启动；手机用 `node ... <port> android-media-dup 10 <serial>`，量出开始到第一帧的时间与原始 / 放大电平）。

**服务商失败情形（假服务端回放，不连网）**：各家真实的出错格式放在 `apps/api/src/stt/fixtures/<provider>.ts`（每家一个文件，注明文档地址；DeepSeek 在 `src/reply/fixtures/deepseek.ts`）：握手 401 / 403 / 429 / 5xx（带 JSON 体）、没有 `type` 的 `{code,message,request_id}` 帧后紧接 TCP 直接断开（客户端只看到 1006）、`{"type":"error",...}` 帧、带 code 与 reason 的正常关闭、没有任何帧的中途断开、限流与内部错误。`stt/failure-shapes.test.ts` 把每家 × 每种情形走完整条路径（适配器 → `SttSession` → 页面收到的 `stt_error` / `stt_status`），断言：服务端说过的原话与 code 必须出现在给页面的消息里（不能只剩「连接断开（1006）」）、致命的只报一次且不重连、可重试的会带原因重连、连续握手失败 9 次后写明「已放弃」。`key-check-shapes.test.ts` 用同一批夹具检查 key 检测（各家 HTTP 响应），`reply/deepseek-failures.test.ts` 检查 DeepSeek 的 401 / 402 / 429 / 5xx / HTML 网关页 / 非 JSON / 空内容 / 截断给页面的中文提示。**新增服务商必须同时补上它自己的失败情形夹具**（`PROVIDER_FIXTURES` 少一家测试就会失败）。

**Key 检测**（`key-check.ts`，`POST /api/secrets/check {name}` → `{ok:true, detail, latencyMs?}` 或 `{ok:false, reason, configured}`；注入 fetch，测试不连网）：DeepSeek 读 `/user/balance`（`balance_infos` 每个币种一项且顺序不定，只列有余额的）；ElevenLabs 读 `/v1/user`，401 的 `detail.status` 是 `invalid_api_key` 为无效、响应里有 `missing_permissions` 当 key 有效；Soniox 读 `/v1/models`。前端 `lib/key-check-store.ts` 保存每个 key 最近一次结果（页面生命周期内），设置页打开时对已配置的 key 检测，`KeyRow` 显示并可重新检测；`lib/health.ts`（`recognitionHealth`、`replyHealth`、`healthStatus`）用它在主界面一行状态和开关面板的识别服务 / 回复模型旁的状态点里报告 key 失败。


## 手机音频通道的归属

后端同一时刻只有一个页面持有手机音频通道，后开的页面接管先开的（先开的收到 `status: stopped, reason: replaced`）。两条规则避免页面互相抢：

- 页面只在可见（`document.visibilityState === "visible"`）时主动打开通道，加载和断线重连时都一样；隐藏的页面等到变为可见再开（`hooks/use-capture.ts`，判断在 `lib/link-policy.ts`）。按「开始」永远可以打开。
- 被接管的页面变为可见且没在通话时，自动悄悄接回，不显示错误；只有通话中被接管才显示「手机音频已被另一个页面接管」。
- 后端：有页面正在录音时，仅仅加载的页面（`record` 不为 1）打开 `/api/stream` 会被拒绝（`refusesTakeover`，回 `error`「另一个页面正在通话中」后关闭，该页不自动重连，按「开始」可接管）。

## 代我说日语（语音合成 + 注入通话）

整体：`POST /api/speak/synthesize`（本机引擎合成，存进内存缓存）→ `POST /api/speak/play {id, output}`（`phone` 注入通话、`mac` 在这台 Mac 上放）。页面只是开关和按钮；播放永远由后端做，页面不播（页面可能开在局域网的另一台电脑上）。

### 本机引擎（`apps/api/src/local-tts/engine.ts`，`local-tts/setup.sh`）

- AivisSpeech Engine（macOS arm64）+ 声音「猩々博士 (雑談ボイス)」（AivisHub `70a875a9-feae-41e6-a586-8cf9e47c6c0b`，AIVMX）装进 `data/local-tts/`（git 忽略，约 1.8 GB；`bench-local/` 里已下过的用 `cp -c` 克隆，不占额外空间）。
- **数据目录**：引擎没有指定数据目录的参数或环境变量（`--help` 与二进制里都没有），数据放在 `$HOME/Library/Application Support/AivisSpeech-Engine`（模型、BERT 缓存）。所以引擎用 `HOME=data/local-tts/home` 运行，数据都在 `data/local-tts/home/Library/Application Support/AivisSpeech-Engine/`，不碰真实的 `~/Library`。试过：用空 HOME 启动，引擎会把默认模型装进去并且**在装完前不开始监听**，所以 setup 把基准测试里已有的模型克隆过来（离线启动即可），没有时 setup 先启动一次引擎让它下载（需网络）。运行时不下载。
- 进程：`engine/run --host 127.0.0.1 --port <空闲端口> --disable_sentry`，只在「代我说日语」开着且「生成语音」开着、并且「内存」组里载入了本地模型时启动；没载入时第一次合成会临时启动，念完 20 秒后释放。就绪流程：`/version` 能答 → `/speakers` 里按名字前缀「猩々博士」找样式 id（不写死）→ 合成一句「はい。」预热 → ready（约 5 秒，之后一句约 0.6–1.1 秒）。合成：`/audio_query` 后把 `outputSamplingRate=48000`、`outputStereo=true`、`prePhonemeLength=<开头留白秒数>` 写进查询再 `/synthesis`（开头留白由 `/api/speak/synthesize` 的 `leadIn` 传入，夹在 0–1 秒，缺省 0.3；实测 0.1 秒时语音起点约 106 ms，0.3 秒约 310 ms；语音按 id 缓存、不按文字，所以没有缓存键要改，每次合成都带当时的值），得到 48 kHz 立体声 WAV（注入和预览用同一份）。请求串行，按调用顺序。
- 状态：`not-installed / stopped / starting / ready / error`（`GET /api/local-tts`）。进程退出显示最后一行输出；声音没装显示出错。关掉开关、页面把配置设成关、API 收到 SIGTERM/SIGINT/SIGHUP 或退出时杀掉子进程；API 被 SIGKILL 时靠 `data/local-tts/engine.pid`：下次启动先杀掉遗留的引擎。

### 通话检测（`speak/call-recording.ts`、`call-monitor.ts`）

CA-15 的发现：注入要在通话 App 已开始录音**之后**注册才进得了通话。所以每秒 `adb shell dumpsys audio | sed -n '/^### Recording Activity/,/^$/p'`（约 0.1 s），把 `rec start|update|stop riid:… src:… pack:…` 当作事件流：每个 riid 取最后一个事件，不是 `stop` 且 `src` 是 `VOICE_COMMUNICATION` 或 `VOICE_CALL` 的算通话（如 `jp.co.rakuten.mobile.rcs`）。连续两次没有才算结束；adb 出错时保持原状态。手机是偏好里的序列号（在线时），否则唯一一台已授权手机。

### 注入（`speak/inject-transport.ts`、`injector.ts`、`opus-framing.ts`）

- 服务端是 scrcpy PR #6439（Cabbache/scrcpy `forward-client-microphone`，提交 `d067ba5`，server 版本 `4.1`），放在 `data/inject/scrcpy-server`（`inject/setup.sh` 从 `bench-local/data/inject/build/server/` 复制；要重编：该提交的 `server/build_without_gradle.sh`，JDK 17 + Android SDK platform 36 / build-tools 36.0.0）。和采集的 scrcpy-server 5.0.1 互不兼容、互不干扰：推到 `/data/local/tmp/call-assist-inject.jar`（sha1 一致就不推），自己的 scid 和 `adb forward tcp:0 localabstract:scrcpy_<scid>`，停止时只 `pkill -f "[s]cid=<scid>"` 并移除自己的 forward。
- 启动命令：`CLASSPATH=… app_process / com.genymobile.scrcpy.Server 4.1 scid=… tunnel_forward=true video=false audio=false control=false client_audio=true send_device_meta=false send_dummy_byte=true cleanup=false`。服务端 accept 后先写一个 dummy 字节（连上才算数，同采集），之后在这条 socket 上**读** Opus。
- **线协议**（读 PR 的 `Server.java` / `AudioDecoder.java`）：服务端只收 Opus（没有 raw PCM 路径）：每包 `4 字节大端长度 + 1 个 Opus 包`，48 kHz 立体声，20 ms（960 采样）一包；服务端用 MediaCodec Opus 解码器写进 AudioPolicy 的 LOOP_BACK 混音（匹配 DEFAULT / MIC / VOICE_COMMUNICATION / UNPROCESSED 采集源）。Opus 编码在后端用 `opusscript`（纯 wasm，无本地依赖，不需要 ffmpeg），AUDIO 模式 96 kbps。
- **节奏**：PR 的客户端按实时节奏发（管道只有 500 KB），所以注入器每 20 ms 发一包：有话发话，没话发预编码的静音包，手机麦克风输入不断流；多句按提交顺序排队，间隔任意。会话在手机上注册成功后才算「已注册」。
- **注入方式**（后端选项，设置里「注入方式」）：`keep-open`（默认）通话开始就注册、一直发静音、通话结束关；`per-utterance` 只在要念时注册，念完约 0.3 s 后关（每句多一次注册的等待，发送毫秒里看得到）。是否在注入期间手机真实麦克风被静音，要真机通话测试，测完再决定默认。
- **开始**：自动（通话录音出现时）或手动（`PUT /api/speak/injection {active}`）。注册失败显示原因，keep-open 每 3 秒重试；手机拔掉、服务端退出显示出错，通话结束时清掉。

### 接口（`speak/routes.ts`，`speak/service.ts`）

`PUT /api/speak/config {enabled, synthesize, hold, strategy, autoInject, serial}`（页面在开关变化或「内存」组载入 / 卸载时发；页面载入时只在开着时才发，不会把别的页面开着的功能关掉）、`GET /api/speak/status`、`PUT /api/speak/injection {active}`、`POST /api/speak/synthesize {text}` → `{id, durationMs, synthMs}`、`GET /api/speak/audio/:id`（WAV，页面点了才试听）、`POST /api/speak/play {id, output}` → `{status: playing|not-in-call|injection-off|not-found|error, durationMs, startMs, to?: "phone"|"mac-only"}`（不是 playing 时 HTTP 409/404；`output: "phone"` 表示「发给对方」：注入已登记就注入手机并同时在 Mac 上放同一份 WAV（`SpeakService.playToOtherParty`，Mac 副本只是给用户听，不影响结果，`to: "phone"`）；没在通话或注入没登记就只在 Mac 上放，`to: "mac-only"`，不再返回 not-in-call/injection-off；Mac 播放期间 `macPlayback` 照旧屏蔽「我」的识别，注入期间麦克风帧照旧不发）、`POST /api/speak {text, output}` 一步做完（带 `play` 结果，没注入时仍返回 id 供试听）。缓存最近 30 句。Mac 播放是 `afplay`（`mac-player.ts`，一次一句，测试用假播放器，不外放）。

### 默认值与语义（开关见 SPEC.md）

输出默认发给手机；「生成语音」「语音生成时机」「播放时机」由页面按开关驱动这几个分步接口（第 2 批的卡片用，本批「试一句」按当前开关走：播放时机为「我点了才播放」时先生成、再点「播放」）；后端不知道时机开关，只提供步骤。

### 界面

`components/speak-panel`（`SpeakSection`）是开关面板里的「代我说日语」组：总开关「启用」关着时组里只有这一行；打开后才显示输出 / 语音 / 注入分段控件和开关、状态行和试一句；第 2 批的开关加进同一组。偏好 `speakForMe`、`speak` 由 App 持有并一起保存。


## Mac 麦克风送进手机通话（`micToCall`，随「代我说日语」自动开）

手机（USB）模式下把这台 Mac 当耳麦：对着 Mac 麦克风说话，声音实时进手机的通话；卡住时用户自己静音，改用「代我说」（翻译加语音，同一条注入通道）。第 2 步（念语音时自动静音等）不在这一步里，只有一条简单规则：念语音（TTS）的时候只发语音，麦克风那几帧丢掉，两个声音不叠。

- **没有单独的开关**：真实通话里发现，注入一登记，手机自己的麦克风就被我们的流替换，而注入器原来发的是静音，对方什么也听不到。所以页面里 `micToCallOn = 代我说日语启用 && 手机模式 && 注入方式为「整通」`（`App.tsx`），为真时就打开 Mac 麦克风送进通话。旧偏好 `micToCall` 已删，存着的旧值被忽略。「代我说日语」组（手机模式）里写「请戴耳机，免得对方听到回声 · 当前输入：设备名」（`MicCapture` 取自媒体轨道的 label，所以蓝牙耳机的话筒看得出来）；整通时再加一行警告「通话中手机自己的麦克风会被替换，你的声音只走 Mac 麦克风」。Mac 模式不显示（已经通过 BlackHole 混入麦克风）。代我说没启用时页面不发 `micToCall` 消息、后端不转发麦克风，和以前一样。
- **按句**：注入方式选「按句」时不强制 keep-open，也不送 Mac 麦克风：念的时候才开会话，其余时间手机自己的麦克风在通话里；顶栏和卡片上的静音按钮隐藏，组里写明这一点。
- **页面**（`hooks/use-capture`、`lib/mic-plan`）：开着时只要音频链路在跑（预热或录音）就打开麦克风并发 16 kHz s16le 二进制，即使「我的麦克风」识别关着；`micPlan` 决定开、关、不动（链路起来才开；不再被识别需要且没有录音时关）。模式用文本消息 `micToCall:{"on":true,"muted":false}` 告诉后端（链路起来后发一次，静音切换时再发，关掉时发一次 off；断线重连后重发），所以不依赖录音，也能中途改。
- **静音**：顶栏的话筒按钮（`MicCallButton`，只在送麦克风进通话时出现，桌面、手机宽度、固定对话的细顶栏里都有，「代我说」卡片头部也有一个）一点切换「电脑麦克风：开」/「电脑麦克风：关」（提示：开「你对着电脑说的话，对方能听到。点一下关掉」，关「对方听不到你。点一下打开」；关时是红色的静音样式，图标 Mic / MicOff），旁边一个小状态：未在通话 / 接入中 / 已接入 / 出错（原因在提示里），来自 `/api/speak/status` 的注入状态（页面开着时 1.5 秒轮询）。静音状态只在页面里，不存偏好，开始录音时回到「开」。静音时麦克风照常发给后端做识别，只是不进通话（所以静音后说中文仍能进「代我说」）。念语音时麦克风自动不送（语音优先，对应的麦克风帧丢掉），语音队列一空就清掉 `MicFeed` 缓冲，所以语音后不会补发过时的约 200 ms 声音，之后自动恢复（除非用户已静音）。
- **没静音时不翻译**：麦克风识别出的中文行不再自动进「代我说」（`ConversationHost.setMicInCall`）——这时用户是在对对方说话；静音后恢复原来的行为。识别开着时它们照旧是对话里的「我」。
- **后端**（`sessions.ts` 的 `CaptureLink.setMicToCall` / `pushMicPcm`，`index.ts` 的 `micToCall` 依赖）：收到模式后，麦克风 PCM 不管有没有录音都转给注入器；识别开着且在录音时仍照旧进识别。链路关闭或被替换时自动撤掉。
- **注入**（`speak/mic-feed.ts`、`speak/injector.ts`）：`MicFeed` 是一个小抖动缓冲：目标约 60 ms（不够不出声，欠载后重新攒到目标），上限 200 ms（超出丢最旧的，免得越拖越晚），16 kHz 单声道线性插值成 48 kHz 立体声，每 20 ms 一包，用单独的一个 Opus 编码器（`createOpusFramer()` 的第二个实例，免得和语音共用编码器状态）。`CallInjector.tick()` 每次发一包：有排队的语音就发语音（同时丢掉对应的一包麦克风）；否则开着且没静音就发麦克风包，没有就发静音。mac-virtual-mic 路径没动。
- **注入要先登记**：`SpeakService` 在「代我说日语开着」或「麦克风送进通话」任一为真时就监视通话并注入（`applyActivity`；之前只看前者），所以代我说关着也能用；麦克风开着时注入策略一律按 keep-open（per-utterance 会关会话，麦克风就断了）。手机序列号取代我说配置里的，没有就用链路带的。
- **要在真实通话里确认的**：对方能不能听清你、延迟是否可接受、静音后对方是否真的听不到、念语音时没有叠音、挂电话后接入状态回到「未在通话」。

## 本地模型手动载入 / 卸载（「内存」组）

- 默认不载入：选了本地识别 / 翻译 / 语音也不启动进程，空闲时不占本地内存。要用的模型在开关面板顶部的「内存」组（`MemoryGroup`）里按「载入本地模型」一次载入，再按「卸载本地模型」释放；只控制这一页的持有，换模型、关页面、停 app 也会退出，不按通话状态自动装卸。
- 载入哪些：`localAsrWanted = 识别开着 && 选的是本地 Qwen3-ASR`；`localMtWanted = 翻译开着 && 来源本地 PLaMo && 识别服务不自带中文`（或代我说开着且翻译模型选本地 PLaMo）；`localTtsWanted = 代我说开着 && 生成语音开着`。`localModelsLoaded = 按钮的载入请求 && 当前还有 wants`：三个 wants 决定实际持有，全部变假时显示回未载入，按钮请求保留到用户按卸载。
- 识别 / 翻译走原来的 WebSocket 持有路径：`useLocalAsr` / `useLocalMt` 的 `selected` 乘上 `localModelsLoaded`，后端不用改。录音中允许载入（请求排队），禁止卸载（按钮灰掉，`MemoryGroup` 里写明原因）。
- 语音引擎走 `PUT /api/speak/config` 的 `hold`：页面总是发 `localModelsLoaded`，`SpeakService.configure` 里 `hold` 为真就启动引擎，否则停掉（「预热引擎」已删除；`hold` 缺省按 false）。页面关闭时 `useSpeak` 在 `pagehide` 里发一次 `hold: false`（`keepalive` 请求），所以关页面也会释放引擎。未持有时 `synthesize()` 仍会临时启动引擎，`letEngineGoWhenIdle` 在每次合成后设 20 s 空闲计时，到点停掉（所以「试一句」不会让引擎一直占着）。`LocalTtsEngine` 用 `bootCount` 让「载入中按卸载」直接停在 stopped，不报错，也不留下孤儿进程。
- 状态文字（`lib/local-models.ts`）：没载入时「未载入」，载入中「载入中…」，好了「可用」；「内存」组里逐项列出当前设置会载入的模型，以及载入用时和峰值内存。顶栏 / 下拉行用同一套文字。
- 实测载入时间（`loadMs`）：识别 4848 ms（峰值内存 3.5 GB）、翻译 8537 ms（2.9 GB）、语音引擎 8784 ms。

## 在 Mac 上通话（楽天 Link 桌面版）

不用手机，在这台 Mac 上用楽天 Link 桌面版（或任何 Mac 通话 app）打电话。后端和开关面板都已做。

```
对方的声音：  通话 app ──Core Audio process tap──► mac-tap tap ──stdout PCM──► MacAppCapture（source=mac-app）──► 原来的整条管线（增益 / 说话检测 / 录音 / 识别）
我的声音：    真实麦克风 ──┐
                         ├─► mac-tap mix（混音）──► BlackHole 2ch ──► 通话 app 的麦克风
合成的日语：  /api/speak ──┘   （stdin：48 kHz 单声道 s16le）
```

### mac-tap 助手（`mac-tap/`，Swift，`mac-tap/setup.sh` 编译、签名后装进 `data/mac-tap/mac-tap`）

- `list-apps`：当前在 Core Audio 里有进程的 app（bundle id、pid、名字、是否正在出声），JSON。`list-devices`：音频设备（uid、名字、输入/输出声道数、采样率）。
- `tap --bundle <bundle id 前缀> | --pid <pid> [--mute] [--seconds N]`：对匹配的进程（Electron 的 helper 进程也算，按 bundle id 前缀匹配）建 `CATapDescription` + 私有聚合设备，下混成单声道 48 kHz s16le 写 stdout，日志写 stderr（`streaming` 表示开始出数据）。`--mute` 让被采集的 app 本身不出声（测试用）。目标 app 没在用音频时最多等 10 秒。
- `mix --mic <uid> --out <uid>`：stdin 读 48 kHz 单声道 s16le 的合成语音，和真实麦克风一起混进输出设备（BlackHole）。麦克风和输出设备时钟不同，各自一个回调，在队列里相遇：麦克风积压超过 200 ms 就裁到 50 ms，欠载补静音；输出所有声道写同一路单声道混音，削波到 ±1。混音与重采样的核心在 `Sources/MacTapCore/`，有 Swift 测试（`swift test`）。
- 退出：stdin 关闭（后端退出或停止）、SIGTERM/SIGINT/SIGHUP 都会销毁采集和聚合设备后退出。后端停止采集时先关 stdin 再 SIGTERM。
- 楽天 Link 桌面版的 bundle id 没法在这台机器上查（还没装）；网上扫描站写的是 `jp.co.rakuten.link`，未经官方确认。接口的 `defaultBundlePrefix` 是 `jp.co.rakuten`，装好后用 `mdls -name kMDItemCFBundleIdentifier /Applications/<它>.app` 核对，页面从 `GET /api/mac-apps` 的列表里选。

### 权限

- 采集别的 app 的声音要「屏幕与系统音频录制」权限（TCC 里的服务名是 ScreenCapture；`Info.plist` 里 `NSAudioCaptureUsageDescription` 嵌进了二进制）。第一次 `tap` 开始采集时 macOS 弹窗；点「允许」。没点之前助手卡在创建回调那一步，没有数据，后端 4 秒后在日志里提示。之后在 系统设置 → 隐私与安全性 → 屏幕与系统音频录制 里能看到并管理 `mac-tap`。
- 默认 macOS 把权限算给「负责进程」，也就是启动它的 node。助手启动后用 `responsibility_spawnattrs_setdisclaim` 重新启动自己（环境变量 `MAC_TAP_DISCLAIMED`），让权限归 `mac-tap` 自己（日志里 TCC 的 accessing 进程就是 `local.call-assist.mac-tap`）。
- 重新编译后签名变了（临时签名按内容哈希认），要再允许一次。
- 麦克风另需「麦克风」权限（`mix` 第一次读真实麦克风时弹窗）。

### BlackHole（虚拟麦克风）

需要用户自己装：`brew install --cask blackhole-2ch`（会要管理员密码，不由程序代做）。装好后可能要重启 coreaudiod 或重启 Mac 才出现。通话 app 里把麦克风选成「BlackHole 2ch」；扬声器仍选真实的耳机/扬声器。`GET /api/audio-devices` 的 `virtualMic.installed` 为 false 时 message 是「需要安装 BlackHole」，并带 `installCommand`。

### 后端接口

- `GET /api/mac-apps` → `{apps: [{bundleId, name, pids, outputting}], defaultBundlePrefix}`（出声的在前；助手没装 503）。
- `GET /api/audio-devices` → `{inputs, outputs, virtualMic: {installed, uid?, name?, installCommand, message?}}`（`inputs` 不含 BlackHole）。
- WebSocket `/api/stream?source=mac-app&app=<bundle id 前缀>`：和手机来源完全一样的管线，`app` 在后端当作来源的「设备」（录音元数据里的 `serial`）。没有重连（app 退出就显示错误）。
- `GET /api/virtual-mic` → `{state: off|starting|running|error, config: {micUid, outUid}, message?, installCommand?}`；`PUT /api/virtual-mic {micUid?, outUid?, active?}`：选真实麦克风和输出设备（默认 BlackHole），`active: true` 启动混音（只要麦克风声音）、`false` 停。配置改了会重启。
- `POST /api/speak/play` 和 `POST /api/speak` 的 `output` 多一个 `mac-virtual-mic`：合成的语音（立体声下混成单声道）写进混音器，需要时自动启动混音；没选麦克风、没装 BlackHole 时返回 `status: error` 和原因。「代我说日语」关掉时混音也停。

### 通话检测

Mac 模式不需要：虚拟麦克风始终是通话 app 的麦克风，说话直接进混音，不经过 adb 通话检测和注入（`autoInject` 等只对手机有意义）。

### 限制

- 回声：对方的声音从 Mac 扬声器出来，会被 Mac 麦克风再收一遍（混进「我」的声音，也混进给对方的声音），建议戴耳机。CA-18 的防串音在这里也适用。
- 麦克风连续混进虚拟设备，所以对方听到的是真实麦克风加合成语音，两者可以同时出声。
- 没做的：采集中途 app 重启后的自动重连；通话 app 退出的检测。
- 没在真机上验证的：下面 SPEC.md「在 Mac 上通话」里列的。

### 中文输入与翻译（第 2 步）

- **语言按路配置**：`SttSessionConfig.language` / `UtteranceSessionConfig.language` / `LocalChannel.language`（`Language = "ja" | "zh"`，缺省 `ja`），`BeginConfig.micLanguage` 只作用于「我」这一路。语言码按服务商：`LANGUAGE_CODES`（Soniox `language_hints: ["zh"]`；ElevenLabs 实时和批量的 `language_code` 用 `zho`，文档列的是 ISO 639-3，实时接口对中文的说明不全，没有真 key 验证）；本地 Qwen3-ASR 的 worker 每个请求带 `language`（`Japanese` / `Chinese`，缺省 `Japanese`）。中文那一路 Soniox 的同传翻译不开；中文句子的 `TranscriptEntry.lang = "zh"`，不算假名读音，也不进回声过滤和之后发给模型的对话。
- **翻译**：`reply/speak.ts`。输入 `SpeakInput { text, topic, keyterms, turns(最近 8 个回合), difficulty, backTranslate }`，系统提示规定忠实、不增不减、自然礼貌的电话口语、难度（同 `LEVELS`）、读音有歧义的词写平假名；主题和对话只用来消歧。输出 `{ja, back_zh, note_zh?}`，代码校验（有 `ja` 且含假名、不超过 160 字符、要回译时 `back_zh` 非空）后补上本地算的 `reading`（`SpeakTranslation`）。路径同回复：DeepSeek 由后端调（`POST /api/reply/speak`，思考关闭）；Claude（OS）由页面调 OS，先 `/speak/prompt` 再 `/speak/finalize`。每句话一次调用，没有第二次。
- **流程**（`web/src/lib/speak-flow.ts`，`SpeakFlow`）：每句是一条 `SpeakLine`，状态 `draft → translating → translated → synthesizing → ready → playing → played`，另有 `not-in-call`、`error`（带 `failedStep`，重试只重做那一步）。开关由 `ConversationHost.configureSpeak` 交给它：翻完是否自动生成（生成时机）、生成完是否自动念（播放时机）、生成语音关则只有文字、输出 phone/mac（手机模式由偏好 `speak.toPhone`「发给对方（手机）」决定：开 → phone，关 → mac，默认开，旧 `output` 迁移；Mac 模式用 `macOutput`）。结果 `to: "mac-only"` 时这句记成 `macOnly`、`said: false`（对方没听到），卡片写「未在通话，只在 Mac 上放了」；注入成功写「已念给对方」，只选 Mac 写「已在 Mac 上放」。翻译成功时 `Conversation.recordSpeakLine` 把它记成 `kind: "speak"` 的「我」的回合（`text` 是日语，`zh` 回译，`fromZh` 是中文原话，`said` 念出去后为真），同时存进录音；`said` 为真才会作为「我说了」出现在之后建议回复的对话里，也让之前的建议回复变淡。编辑日语会丢掉旧语音和回译。
- **Mac 外放时屏蔽「我」**：`speak/mac-playback.ts` 的时钟由 `AfplayPlayer` 在 afplay 开始到结束时标记，`CaptureLink.pushMicPcm` 在播放中和播完后 300 ms 内把麦克风样本换成静音（时间线长度不变）。不依赖防串音开关。
- **界面**：`components/speak-card.tsx`，对话区输入框上方（桌面和手机都在对话那一栏里），只有「代我说日语」打开时出现；对话下面的输入框只有一种用途，跟着开着的功能走（`lib/reply-modes` 的 `typedMode`）：建议回复开着是「我想说…」（生成回复），代我说日语开着是「用中文说你想说的话」（翻成日语），都关着时不显示输入框（「输入对方说的日语」那一行与二者无关，识别关着时照旧出现）；两个功能互斥，所以不再有「生成回复 / 代我说」切换。

**翻译模型**（偏好 `speakModel`：`deepseek` / `claude` / `plamo`，第一次读不到时跟当时的回复模型，行为不变；`lib/speak-model`）：开关面板「代我说日语」组里的「翻译模型」一行，只在「启用」开着时出现，卡片标题写「翻译模型：…」。DeepSeek / Claude 走原来的路径（`/api/reply/speak`，或 OS Claude 的 `/speak/prompt` + `/speak/finalize`）。本地 PLaMo：页面在 `translateSpeakLocal` 里用 `host.translator`（和对方翻译同一条 `/api/local-mt/ws`，同一个 `LocalWorker` 队列和 `mt` GPU 闸）发 `direction: "zh-ja"`、`standalone: true`、通话主题作 `context` 的请求，不带历史也不进对方那条 ja→zh 的历史；「回译中文」开着时再发一次 `ja-zh`、`standalone` 的请求把日语译回中文（关着不发）；日语交给 `/api/reply/speak/finalize`（`meta.model = PLaMo`）校验并算假名。N5 / N4 对 PLaMo 不适用，界面不提。

**PLaMo 的翻译参数**（只在翻译模型 = 本地 PLaMo 时在「代我说日语」组里显示，存在 `speak.plamo`，`lib/plamo-speak`；对云端模型无意义）：「语体」默认 / 礼貌 / 普通（`form` 不传 / `polite` / `plain`，默认礼貌）；「简单日语」（目标语言 `ja-easy`，模板不允许和 `form` 一起用，所以开着时语体行灰掉、不传 `form`，默认关）；「通话主题作背景」（主题作 `context`，默认开）；「预习单词作术语表」（默认开，旁边显示条数；预习单词的中文按 `、，,/；;` 拆成多条，各指向日语原文，去重去空，最多 40 条）；「示范例句」（可折叠的文本框，每行 `中文 = 日语`，最多 8 对，格式不对的行忽略，默认空，只在占位里示范格式；作为 few-shot 的前置（用户, 译文）消息对）。请求（`zh-ja`）多带 `form / easy / glossary / examples`，后端 `local-mt/options.ts` 的 `cleanSpeakOptions` 再清一遍（form 只认 polite / plain，easy 时丢 form，术语和例句各自限长、含 `<|plamo:` 的丢掉、条数封顶），`examples` 作为该请求的 `history`；`worker.py` 把 `form`、`ja-easy`、`glossary` 交给 `apply_chat_template`。回译（ja→zh）不带这些。

**改原话**：识别出的中文可能不对，所以代我说卡片上最新一句永远留着「原话」，旁边一个铅笔按钮（「编辑原话」，处理中灰着）。点开后原话变成输入框，回车或「重新翻译」保存，Esc 或「取消」放弃；文字没变就只是关掉。改了就用这一句当前的翻译模型（和 PLaMo 参数）重新翻译同一句（`SpeakFlow.editOriginal`）：日语、回译、模型标签、旧语音都换掉，然后照生成时机 / 播放时机走；已经念过的句子重新翻译后不会自动再念，停在「语音已就绪」等用户点「念」；还是草稿的句子只改文字，等「翻译」。对话里那一条「我（代说）」原地更新（文字、回译、原话、模型、「未念」），录音里的条目走同一个 id 的更新，不会多出一条。

**对话里中文的出处**：代我说卡片和对话里「我（代说）」的那一行，用户自己的中文前缀「原话」，译出的日语翻回中文的那一行前缀「回译」（小而淡，同一行；`components/source-tag`）。「回译」后面写是哪个模型做的（「回译 · DeepSeek / Claude / PLaMo」），日语那一行的元信息里也有同样的小标签；模型记在每一句上（`SpeakLine.engine`，转写条目的 `engine` 字段，存进录音），翻译当时是哪个就是哪个，之后改了翻译模型也不会改旧句子的标签。悬停说明「把译出的日语再翻回中文，用来核对意思有没有偏」，DeepSeek / Claude 后接「和日语是同一次调用生成的」，PLaMo 后接「由 PLaMo 另跑一次日译中」。后端 `worker.py` 对每个（方向, 是否 standalone）各留一份提示缓存，所以 zh→ja 和回译都不会挤掉对话的 ja→zh 前缀缓存。选了 PLaMo 且「启用」开着时页面持有本地翻译进程（`useLocalMt` 的 `selected` 是「对方翻译用 PLaMo 或 代我说用 PLaMo」）。

### 页面（开关面板里的 Mac 模式）

- **模式**：偏好 `callMode`（`phone` 默认 | `mac`）。`lib/call-mode.ts` 决定采集目标（`captureTarget`：Mac 模式是 `{source: "mac-app", serial: 所选 bundle id}`，手机模式和以前一样）和代说输出（`speakOutputFor`：Mac 模式用 `speak.macOutput`，手机模式用 `speak.output`）；`capture-client.streamQuery` 对 `mac-app` 用 `app=` 而不是 `serial=`。切换模式会换采集目标，页面自动重连；录音中不能切。
- **通话 app**：`hooks/use-mac.ts` 的 `useMacApps` 取 `/api/mac-apps`（8 秒轮询，录音中暂停，手动刷新随时可用）；`lib/mac-apps.resolveMacApp`：用户选过的优先（即使它已退出，下拉里标「未运行」），否则取 bundle id 以 `defaultBundlePrefix` 开头的那个，没有就没有目标、开始按钮灰着。采集预热和手机一样：选好 app 就先连，第一次会触发系统授权。
- **状态**：`lib/mac-app-status.macAppStatus` 把采集阶段、错误和「后端日志里出现了系统音频录制授权提示」合成顶栏一行（`MacAppBadge`）和一条琥珀色提示（`MacAppAlert`，写怎么授权）；`PhoneBadge` / `PhoneAlerts` 在 Mac 模式不渲染。详情里的状态说明也按模式换文字。
- **虚拟麦克风组**（`components/mac-panel`、`useVirtualMic`）：`/api/audio-devices` 每 10 秒、`/api/virtual-mic` 每 3 秒；偏好 `virtualMic {micUid, outUid}`，后端重启会忘记选择，所以设备列表出来后页面把选择再发一次（麦克风缺省取第一个输入，输出缺省 BlackHole）；混音开关是 `PUT /api/virtual-mic {active}`，改设备时若混音开着会带着 `active: true` 重启。没装 BlackHole 时显示 `brew install --cask blackhole-2ch`（可复制，局域网 http 页面没有 clipboard API 时退回 `execCommand`）；没有麦克风输入时下拉写「没有麦克风」并说明这台 Mac mini 没有内置麦克风。
- 手机模式的界面和请求和以前完全一样（`capture-url.test.ts`、`call-mode.test.ts` 守着）；测试在 `lib/*.test.ts`、`components/mac-panel.test.tsx`（`renderToStaticMarkup`，没有 DOM）。
