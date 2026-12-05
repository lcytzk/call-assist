# 手机麦克风注入验证（scrcpy PR #6439，研究用）

目标：Mac 通过 USB adb 把音频（猩々博士日语 / 1 kHz 音）注入手机麦克风，打 楽天 Link 电话看对方能否听到。

## 机制
scrcpy server（shell 身份，持有 MODIFY_AUDIO_ROUTING）注册 AudioPolicy，建一个 ROUTE_FLAG_LOOP_BACK 的 mix（MIX_ROLE_INJECTOR），
规则匹配采集源 DEFAULT / MIC / VOICE_COMMUNICATION / UNPROCESSED；Mac 端用 ffmpeg 读文件 -> Opus -> socket -> 手机解码 -> AudioTrack 写入 mix。
Android 13+ 才有权限；注意不匹配 VOICE_RECOGNITION / CAMCORDER；蜂窝（modem）通话不经过这条路径，VoIP 类（楽天 Link 若走 VoIP）才可能有效。

## 构建产物（不入库，在 data/inject/）
- 客户端 `data/inject/build/app/scrcpy`、服务端 `data/inject/build/server/scrcpy-server`（PR 分支 d067ba5，version 4.1，与 brew 的 scrcpy 5.0.1 不兼容，必须成对使用）
- 服务端用 `server/build_without_gradle.sh` + JDK17（`data/inject/jdk`）+ SDK（`data/inject/sdk`，platform 36 / build-tools 36.0.0）编出
- 音频：`data/inject/audio/`（`python3 inject/make_audio.py` 重新生成；会临时起 AivisSpeech 引擎，结束后关闭，不外放）
  - `voice_loop.wav` 语音 + 4 秒静音，`tone_1k_loop.wav` 5 秒 1 kHz + 4 秒静音（整体循环由 scrcpy 自己做）

## 测试步骤
1. 手机插 USB，开 USB 调试并授权；先停掉 call-assist 的采集（它也会往手机推 scrcpy-server，两个 server 会冲突；脚本检测到手机上有 app_process 会拒绝运行，`FORCE=1` 可跳过）。
2. 先在手机上拨通 楽天 Link 电话（对方为另一部手机），接通后再运行（也可先运行再拨，两种顺序都试）：
   `bench-local/inject/test.sh voice`（或 `tone`，或任意音频文件路径；多设备时加序列号为第 2 参数）
3. 手机端：用听筒或开免提都试一次；对方是否听到、听到的是注入的声音还是手机真实麦克风？
4. 停止：Ctrl+C。之后可恢复 call-assist 采集。
- 额外 scrcpy 参数用 `SCRCPY_EXTRA="..."` 传入，例如只测 `--audio-source=voice-call-downlink`（注意：该 PR 与 voice-call / voice-call-uplink 不兼容）。
- 已知问题（PR 评论）：通话中可能出现 `Could not read audio` 报错但仍有声；有人反馈只被手机录音录到而对方听不到；三星通话仍用内置麦克风；骁龙机型有问题。
- 脚本默认 `--no-video --no-audio --no-control`（只注入）；该组合未经真机验证，若 server 连接失败，去掉 `--no-control` 或去掉 `--no-video` 重试。
