# 电话助手 (call-assist)

pocket-os 的进程型 app（Hono + React）。只录手机里对方的声音（楽天 Link 等网络电话、手机播放的声音）：开着页面就先准备好，按「开始」立刻录，自动放大，每次存成一段去掉前后无声部分的录音。

- `apps/api`：Hono + `ws`。`adb` / `scrcpy-server`、自动增益、说话检测、录音存储、`adb track-devices` 监视、`/api/devices`（含 SSE）、`/api/sessions`、`WS /api/stream`。
- `apps/web`：React + shadcn/ui。手机状态、开始 / 停止、状态、电平、录音列表。
- 需求与设计见 `SPEC.md`、`DESIGN.md`；任务在 `backlog/`。

测试：`pnpm --filter api test`、`pnpm --filter web test`。无手机时用「测试音」验证整条链路：
`node apps/api/scripts/check-stream.mjs <port> test-tone 4`。
