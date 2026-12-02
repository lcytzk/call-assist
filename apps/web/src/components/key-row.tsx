import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { ExternalLink, RefreshCw } from "lucide-react"
import { useState } from "react"
import { FIELD_CLASS } from "@/lib/field-class"
import { type KeyCheckState, runKeyCheck } from "@/lib/key-check-store"
import { KEY_GUIDES } from "@/lib/key-guides"
import { saveSecret } from "@/lib/secrets-client"

interface KeyRowProps {
  keyName: string
  configured: boolean | undefined
  check: KeyCheckState | undefined
  onSaved: () => void
}

export function KeyRow({ keyName, configured, check, onSaved }: KeyRowProps) {
  const guide = KEY_GUIDES[keyName]
  const [value, setValue] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const save = async () => {
    setSaving(true)
    try {
      await saveSecret(keyName, value)
      setValue("")
      setError(undefined)
      onSaved()
      void runKeyCheck(keyName)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">{guide.label}</span>
        {configured && check ? (
          <CheckStatus check={check} onRecheck={() => void runKeyCheck(keyName)} />
        ) : (
          configured !== undefined && (
            <Badge variant={configured ? "secondary" : "outline"} className={configured ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>
              {configured ? "已配置" : "未配置"}
            </Badge>
          )
        )}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <input
          type="password"
          name={keyName}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={configured ? "粘贴新的 key 以替换" : "粘贴 key"}
          aria-label={guide.label}
          className={FIELD_CLASS}
        />
        <Button type="submit" disabled={!value.trim() || saving}>
          保存
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer py-1 text-muted-foreground">怎么申请</summary>
        <ol className="mt-1.5 flex list-decimal flex-col gap-1 pl-4 leading-snug text-muted-foreground">
          {guide.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {guide.note && <p className="mt-1 leading-snug text-muted-foreground">注：{guide.note}</p>}
        <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          {guide.links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
            >
              {link.label}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          ))}
        </p>
      </details>
    </div>
  )
}

function CheckStatus({ check, onRecheck }: { check: KeyCheckState; onRecheck: () => void }) {
  const checking = check.status === "checking"
  const slow = check.status === "ok" && check.latencyMs !== undefined && check.latencyMs >= 1000
  return (
    <span role="status" className="flex min-w-0 items-center gap-1 text-xs">
      {checking && <span className="text-muted-foreground">检测中…</span>}
      {check.status === "ok" && <span className={slow ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}>{check.detail}</span>}
      {check.status === "failed" && <span className="text-destructive">{check.reason}</span>}
      <Button type="button" variant="ghost" size="icon-xs" aria-label="重新检测" disabled={checking} onClick={onRecheck}>
        <RefreshCw className={checking ? "animate-spin" : undefined} aria-hidden />
      </Button>
    </span>
  )
}
