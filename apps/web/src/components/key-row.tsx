import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { ExternalLink } from "lucide-react"
import { useState } from "react"
import { FIELD_CLASS } from "@/lib/field-class"
import { KEY_GUIDES } from "@/lib/key-guides"
import { saveSecret } from "@/lib/secrets-client"

interface KeyRowProps {
  keyName: string
  configured: boolean | undefined
  onSaved: () => void
}

export function KeyRow({ keyName, configured, onSaved }: KeyRowProps) {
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
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">{guide.label}</span>
        {configured !== undefined && (
          <Badge variant={configured ? "secondary" : "outline"} className={configured ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>
            {configured ? "已配置" : "未配置"}
          </Badge>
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
        <summary className="cursor-pointer text-muted-foreground">怎么申请</summary>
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
