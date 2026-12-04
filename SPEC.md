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

## 已做（第 2 批：实时日语识别、假名、中文与建议回复）

- [x] 后端流式识别层（与服务商无关）：接口 `start({sampleRate:16000, language:'ja', keyterms, topic, translate}) → {push(pcm), stop()}`，事件 `partial / final / timing / translation / status / reconnect / error`。录音链路里放大后的 PCM 同时降到 16 kHz 送给选中的服务商；音频不经浏览器，key 只在这台 Mac 上。
- [x] 四个识别方案：阿里同传（Qwen3.8-LiveTranslate，日语原文与中文同传一起出，走免费额度，排第一）、ElevenLabs Scribe v2 Realtime、阿里 Qwen3-ASR-Flash-Realtime（国际站和中国大陆站都支持）、Soniox（stt-rt-v6，翻译默认关）。断线、服务端限时（ElevenLabs 约 10 分钟、Soniox 413）自动重连并接上时间线；错误原文显示。没配置的服务商显示「未配置」，录音照常。
- [x] 每次录音存 `transcript.jsonl`（时间已换算成裁剪后的音频时间，带 出字 / 定稿 / 回复 延迟、读音、中文、建议回复）；录音列表里可展开文字记录，点一行跳到那句音频。
- [x] 「本次通话主题」（多行中文，回复的唯一事实依据）与「关键词」（逗号分隔，传给支持偏置的服务商）；每次录音的 `session.json` 记着它们。
- [x] 假名：全部由代码算，不用模型。UniDic 形态分析（lindera）+ 数字和量词读法表（いっぽん／さんぼん／ろっぽん／はっぷん／ひとり／ついたち／よじ／しちじ／くじ／はたち／さんぜんごひゃくえん …）+ 领域词典（`apps/api/src/kana/user-dict.tsv`）+ 多音词表（`heteronyms.tsv`，≥ 60 条）。读音随上下文变的词用点状下划线标出并给出其他读法，词典没有读音的词原样显示并标「读音未知」，从不猜。
- [x] 对话区：对方每句的日语、大字假名、中文；灰色的正在说的那句；每句 出字 / 定稿 / 回复 用时。「识别」开关关着时，对话区下方出现「输入对方说的日语」（测试用，走同一条路，标「手动」），没有识别 key 也能用整套流程；识别开着时不显示。
- [x] 建议回复：对方每句定稿后调用一次模型（DeepSeek 由后端调用，默认；或 OS 的 Claude，页面调 `/_os/llm`），给出 `their_zh / reply_ja / reply_zh / note_zh`；大面板里是超大假名，下面是带注音的日语和中文，「重新生成」，以及始终可见的四张救场卡。回复难度默认「最简单」（N5，最多 2 句、每句约 20 个假名），可选「简单」（N4）。
- [x] 「我想说…」：通话中随时用中文敲几个关键词（晚10分／包间?／2人 7点），模型结合主题和最近几轮补全成完整意思（`intent_zh`，「理解为：…」显示在回复上方）并给出日语。单个输入框，回车生成，按 `/` 聚焦。给之后回复加要求，直接改「本次通话主题」：通话中可以改，从下一次回复起生效，保存的录音记最新的主题。
- [x] 基准：`pnpm --filter api bench -- <wav…>` 三家同台比出字 / 定稿延迟、CER（含假名 CER）、重连与错误；`pnpm --filter api reply-bench` 比回复模型的 p50 / p95。

## 识别、模型与两个开关

识别服务和模型是两件独立的事，可以自由组合；主界面有两个开关，可以分开测试：

- **识别**（开关，默认开）：关了「开始」只录音，不连任何识别服务；关着时才有「输入对方说的日语」这个输入框。录音中不能改，下次开始生效。
- **翻译**（设置里的开关，默认开，`translateByModel`）：模型是否翻译对方每句话。识别服务自己出中文时（阿里同传一直出；Soniox 开了同时翻译）这个开关灰着，写「由识别服务翻译（同传）」/「由 Soniox 翻译」，模型不翻译。手动输入的句子视为识别服务不出中文。
- **建议回复**（开关，默认开，通话中随时可切）：关了对方每句话仍只调用一次模型，但只要忠实的中文翻译（`their_zh`），不要回复；建议回复面板显示「建议回复已关闭」和「为最新一句生成」（明确要求，会生成回复），四张救场卡照常。「我想说…」是用户的明确操作，不受开关影响。识别服务自己出中文（阿里同传一直出；Soniox 开了同时翻译）时，中文直接显示在原文下面（阿里同传的标「同传」），建议回复关闭则识别出来的句子不调用模型；开着则仍每句只调用一次模型，但只要回复，不覆盖已显示的中文。

每句对方的话最多一次模型调用，由「翻译」（模型翻译）和「建议回复」决定：两个都要 = 一次 reply（带 `their_zh`）；只翻译 = translate；只回复 = reply 且不要 `their_zh`（`target.skipZh`，识别服务已出中文时也一样）；都不要 = 不调用。「我想说…」和「为最新一句生成」是明确操作，照常出回复。「建议回复」在主界面和设置里是同一个开关（同一份状态）。

设置是独立的一页（`/settings`，主界面右上角齿轮进入，浏览器「后退」可回），分两块：「识别」（阿里同传 / ElevenLabs / 阿里 Qwen / Soniox 四选一，每张卡显示自己的 key 检测结果；下面只显示所选服务的模型 id 与地域、key、怎么申请、Soniox 的同时翻译；录音中不能换）和「翻译与建议回复（模型）」（顶部「翻译」「建议回复」两个开关；下面 DeepSeek / Claude（OS）二选一，DeepSeek 要 key 和模型名，Claude 用 OS 的模型设置；回复难度，建议回复开着才显示；两个开关实际都关时整块收成「模型未使用」），再下面是「实验：普通电话」。要的 key：所选识别服务的 key（`ELEVENLABS_API_KEY` / `DASHSCOPE_API_KEY` / `SONIOX_API_KEY`）和 `DEEPSEEK_API_KEY`（选 Claude（OS）时不需要）。主界面只留一行「识别：… · 可用 ｜ 模型：… · 可用」和「去设置」；识别关了显示「识别：已关」，模型一栏按实际用途显示「仅翻译」「仅回复」「翻译+回复」，完全用不上时显示「模型：未使用」且不查 key。

选择记在浏览器本地（`recognizer`、`recognize`、`suggestReply`、`translateByModel`）。旧的 `scheme` 迁移：elevenlabs / qwen / soniox 变成对应的识别服务；「只要建议回复」变成识别关，识别服务取已配了阿里 key 时的阿里同传，否则 ElevenLabs。以后加识别服务要在 `lib/recognizers.ts` 加一项，并补上它的失败情形夹具。

## 本地识别（这台 Mac，不用 key）

- [x] 识别里可选「本地 Qwen3-ASR」：声音不出本机、不联网、不花钱；说完一句（停顿约 0.5 秒）约 1 秒出日语。中文和建议回复仍由设置里的模型出。
- [x] 只在选中时运行（常驻约 2.6 GB 内存，载入时峰值约 4 GB），换掉、关页面、停 app 后退出；状态显示 启动中 / 就绪 / 出错。
- [x] 用前在终端运行一次 `local-asr/setup.sh`（这台 Mac 已装好）。
- 默认仍是原来的识别服务。细节见 DESIGN.md「本地识别」。

## 密钥放哪里

在设置页里直接填 key（只写不读：页面看不到已存的值，只显示「已配置 / 未配置」，已配置的会自动检测是否可用，见下），后端写进应用目录（`data/apps/call-assist/`）下的 `.env.local`（已在 `.gitignore`，样板是 `.env.local.example`）；也可以手动编辑，格式 `名字=值`，改完不用重启：

| 名字 | 用途 |
|---|---|
| `ELEVENLABS_API_KEY` | ElevenLabs Scribe v2 Realtime |
| `DASHSCOPE_API_KEY` | 阿里百炼（国内，北京）或 Model Studio（国际，新加坡）的 key，两个地域的 key 互不通用，由后端自动识别 |
| `DASHSCOPE_REGION` | `intl` 或 `cn`，检测 key 时自动写入，不在设置页输入；没有时按 intl 试，401 再试 cn 并记下 |
| `SONIOX_API_KEY` | Soniox |
| `DEEPSEEK_API_KEY` | 回复建议（DeepSeek）；`DEEPSEEK_MODEL` 可选，默认 `deepseek-flash` |

### Key 检测

设置页打开时和保存 key 后，对已配置的 key 自动检测，每个 key 旁显示「检测中… / 可用 · … / 失败原因」和「重新检测」。后端 `POST /api/secrets/check {name}`（不回显 key）：

- 阿里：先后用 key 连国际站、国内站的实时端点（握手 401 表示不是这个地域），连上后发 `session.update` 和约 100 ms 静音，等 3 秒看有没有错误帧（欠费会在这时才出现）；同传和纯识别两个模型分别检测、分别显示（如「同传 可用 · 纯识别 欠费（Arrearage）」）；认得的地域写进 `DASHSCOPE_REGION`，识别时用它，两边都不认显示服务商的错误码。
- DeepSeek：`GET /user/balance`，显示余额（各币种里有钱的）；余额不足、key 无效分别说明。
- ElevenLabs：`GET /v1/user`；`invalid_api_key` 是 key 无效，缺 `user_read` 权限（`missing_permissions`）按 key 有效处理并提示。
- Soniox：`GET /v1/models`。
- 网络不通显示「连不上 主机：原因」，每步超时 8 秒。主界面的一行状态用页面里最近一次检测结果，失败时显示「阿里 key：…」。

可选：`ELEVENLABS_VAD_SILENCE_SECS`、`QWEN_SILENCE_MS`、`SONIOX_MAX_ENDPOINT_DELAY_MS` 调断句；`DASHSCOPE_WS_URL`（优先于地域；如新的 `<WorkspaceId>.ap-southeast-1.maas.aliyuncs.com` 域名）、`ELEVENLABS_WS_URL`、`SONIOX_WS_URL`、`DEEPSEEK_URL` 改地址。Key 不进日志、不发给页面。

## 待验证（需要用户实测）

- 先按「开始」再拨号：`playback` 采集要在通话把音频模式从 MODE_NORMAL 切到 MODE_IN_COMMUNICATION、并创建 VoIP AudioTrack 之后仍然拿得到声音，通话结束、再打下一通也不用重新开始。做成了应该可以，但手上没法打电话，**需要用户实测：先开始，再拨号**。
- 普通电话 + `voice-call-downlink` 是否可用（CA-2 的遗留项）。

## 还没验证（需要 key 或真实通话）

- 三家真实服务的实际表现（协议按官方文档写、用本地假服务器测过消息序列，但没有真 key）：任务「三家识别实测选型」。
- DeepSeek 的真实延迟与回复质量：拿到 key 后 `pnpm --filter api reply-bench`。
- OS 的 Claude 回复路径：OS 的大模型调用目前关着（503 `disabled`），页面会显示「大模型未开启（OS 设置）」。

## Later

- Mac 上其他 app 的声音：Core Audio process tap（macOS 14.4+），作为新的来源。
- 翻译手机上任何正在播放的视频（来源同「手机声音」，下游不变）。

## Data

录音存在 app 目录的 `data/sessions/`（已 git 忽略）：16 kHz 单声道 16 位 WAV（约 1.9 MB / 分钟，够语音识别，比 48 kHz 小三倍）、`session.json`（开始 / 结束时间、来源、时长、重连次数、裁剪偏移、主题、关键词、识别服务）和 `transcript.jsonl`（每个回合一行）。偏好（手机、是否用普通电话、自动放大）存 localStorage。没有数据库。

## Stack

形状：`web+ts` 进程型 app（Hono on Node + React/TS/Vite + shadcn/ui），一个端口同时提供构建后的前端、`/api` 与 WebSocket。

为什么要进程：后端要派生 `adb` / `adb shell`（app_process 跑 scrcpy-server）子进程，管理 `adb forward`，把 PCM 从本地 TCP 转成 WebSocket，并把录音写到磁盘；isolate / static 做不到。

回复建议用大模型：默认 DeepSeek（后端 `POST /api/reply` 调用，key 在 `.env.local`，非思考模型 `deepseek-flash`、JSON 模式），备选 OS 的 Claude（页面调 `/_os/llm`，默认 sonnet + 最低思考强度，在设置里可换）；每次用户操作只调一次模型，校验在代码里做，不为校验再调一次。假名不由模型给。

## Assumptions

- 只需要对方的声音（以及手机里播放的声音），不采集任何麦克风输入，也不录「双方」。
- 手机用 USB 连接并开了 USB 调试；`playback` + dup 需要 Android 13 以上。
- Mac 已装 `adb` 与 `scrcpy`（5.0.1，需与自带的 scrcpy-server 同版本）；后端按环境变量 `ADB_PATH` / `SCRCPY_PATH` / `SCRCPY_SERVER_PATH`，其次 PATH 与常见 Homebrew 目录查找。
