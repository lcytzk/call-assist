import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { ArrowLeft } from "lucide-react"
import { useEffect } from "react"
import { KeyRow } from "@/components/key-row"
import { ModelSettings } from "@/components/model-settings"
import type { ReplyBackendStatus } from "@/hooks/use-providers"
import { FIELD_CLASS } from "@/lib/field-class"
import type { ReplyProvider } from "@/lib/reply-client"
import { type KeyChecks, runKeyCheck } from "@/lib/key-check-store"
import type { Health } from "@/lib/scheme-health"
import { DEEPSEEK_KEY, SCHEMES, type SchemeId, keysFor, schemeById } from "@/lib/schemes"

export interface SettingsPageProps {
  scheme: SchemeId
  onSchemeChange: (scheme: SchemeId) => void
  translate: boolean
  onTranslateChange: (translate: boolean) => void
  replyProvider: ReplyProvider
  onReplyProviderChange: (provider: ReplyProvider) => void
  deepseekModel: string
  onDeepseekModelChange: (model: string) => void
  difficulty: "n5" | "n4"
  onDifficultyChange: (difficulty: "n5" | "n4") => void
  ordinaryCall: boolean
  onOrdinaryCallChange: (enabled: boolean) => void
  recording: boolean
  configured: Record<string, boolean> | undefined
  reply: ReplyBackendStatus | undefined
  statusError: string | undefined
  replyHealth: Health
  keyChecks: KeyChecks
  onKeySaved: () => void
  onBack: () => void
}

export function SettingsPage(props: SettingsPageProps) {
  const scheme = schemeById(props.scheme)
  const replyIsDeepseek = props.replyProvider === "deepseek"
  const keyNames = keysFor(scheme, replyIsDeepseek)
  const configuredKeys = keyNames.filter((keyName) => props.configured?.[keyName]).join(",")

  useEffect(() => {
    for (const keyName of configuredKeys.split(",").filter(Boolean)) void runKeyCheck(keyName)
  }, [configuredKeys])

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-2xl flex-col gap-4 px-4 py-4">
      <header className="flex items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="返回" onClick={props.onBack}>
          <ArrowLeft aria-hidden />
        </Button>
        <h1 className="text-base font-semibold tracking-tight">设置</h1>
      </header>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">方案</h2>
        <div role="radiogroup" aria-label="方案" className="flex flex-col gap-1.5">
          {SCHEMES.map((option) => (
            <label
              key={option.id}
              className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card px-3 py-2 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-not-allowed has-disabled:opacity-60"
            >
              <input
                type="radio"
                name="scheme"
                value={option.id}
                checked={option.id === props.scheme}
                disabled={props.recording}
                onChange={() => props.onSchemeChange(option.id)}
                className="mt-1 accent-primary"
              />
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-2 text-sm font-medium">
                  {option.label}
                  {option.tag && <Badge variant="secondary">{option.tag}</Badge>}
                </span>
                <span className="text-xs text-muted-foreground">{option.summary}</span>
              </span>
            </label>
          ))}
        </div>
        {props.recording && <p className="text-xs text-muted-foreground">正在录音，停止后才能换方案。</p>}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">{scheme.label}</h2>
        {props.statusError && <p className="text-xs text-destructive">读不到配置状态：{props.statusError}</p>}
        {keysFor(scheme, true).map((keyName) =>
          keyName === DEEPSEEK_KEY && !replyIsDeepseek ? (
            <p key={keyName} className="text-sm text-muted-foreground">
              回复改用 Claude（OS），不需要
            </p>
          ) : (
            <KeyRow key={keyName} keyName={keyName} configured={props.configured?.[keyName]} check={props.keyChecks[keyName]} onSaved={props.onKeySaved} />
          ),
        )}
        {scheme.id === "soniox" && (
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              同时翻译成中文
              <span className="ml-1.5 text-xs text-muted-foreground">默认关</span>
            </span>
            <Switch checked={props.translate} disabled={props.recording} onCheckedChange={props.onTranslateChange} />
          </label>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">通用</h2>
        <label className="flex flex-col gap-1 text-sm">
          <span>回复用的模型</span>
          <select value={props.replyProvider} onChange={(event) => props.onReplyProviderChange(event.target.value as ReplyProvider)} className={FIELD_CLASS}>
            <option value="deepseek">DeepSeek</option>
            <option value="claude-os">Claude（OS）</option>
          </select>
        </label>
        {replyIsDeepseek ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted-foreground">DeepSeek 模型</span>
            <input
              value={props.deepseekModel}
              onChange={(event) => props.onDeepseekModelChange(event.target.value)}
              placeholder={props.reply?.deepseek.model ?? "deepseek-flash"}
              className={FIELD_CLASS}
            />
          </label>
        ) : (
          <ModelSettings />
        )}
        <ReplyStatusLine health={props.replyHealth} />

        <label className="flex flex-col gap-1 text-sm">
          <span>回复难度</span>
          <select value={props.difficulty} onChange={(event) => props.onDifficultyChange(event.target.value as "n5" | "n4")} className={FIELD_CLASS}>
            <option value="n5">最简单（N5）</option>
            <option value="n4">简单（N4）</option>
          </select>
        </label>
      </section>

      <section className="flex flex-col gap-1.5 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">实验</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            普通电话
            <span className="ml-1.5 text-xs text-muted-foreground">未验证</span>
          </span>
          <Switch checked={props.ordinaryCall} disabled={props.recording} onCheckedChange={props.onOrdinaryCallChange} />
        </label>
        <p className="text-xs leading-snug text-muted-foreground">
          只录手机自带拨号打的电话，这台手机还没验证过；默认关闭时录的是「手机声音」（楽天 Link 等网络电话、手机里的视频，手机照常出声）。
        </p>
      </section>
    </div>
  )
}

function ReplyStatusLine({ health }: { health: Health }) {
  if (health.kind === "unknown") return null
  return (
    <p className="text-xs">
      回复状态：
      {health.kind === "ok" && <span className="text-emerald-600 dark:text-emerald-400">可用</span>}
      {health.kind === "missing" && <span className="text-muted-foreground">未配置（{health.names.join("、")}）</span>}
      {health.kind === "error" && <span className="text-destructive">错误：{health.message}</span>}
    </p>
  )
}
