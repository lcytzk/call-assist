# 电话助手 (call-assist)

pocket-os 的进程型 app（Hono + React）。第 1 批：把对方的声音干净地接进来，不做识别。

- `apps/api`：Hono + `ws`。`adb`/`scrcpy-server` 子进程、PCM 下混、`/api/devices`、`WS /api/stream`。
- `apps/web`：React + shadcn/ui。来源选择、电平与波形、监听、最近 60 秒录音。
- 需求与设计见 `SPEC.md`、`DESIGN.md`；任务在 `backlog/`。

测试：`pnpm --filter api test`、`pnpm --filter web test`。无手机时用「测试音」验证整条链路：
`node apps/api/scripts/check-stream.mjs <port> test-tone 4`。
