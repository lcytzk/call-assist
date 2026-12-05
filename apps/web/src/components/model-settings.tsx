import { useEffect, useState } from "react"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { getModelSettings, setModelSettings, type LlmEffort, type ModelSettings as Settings } from "@/lib/llm"

const FOLLOW_OS = "__os_default__"
const EFFORT_LABELS: Record<LlmEffort, string> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
}

/** The model and thinking effort this app's calls use, for the app's settings screen. Needs the shadcn `select` component. */
export function ModelSettings() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getModelSettings()
      .then(setSettings)
      .catch((failure: Error) => setError(failure.message))
  }, [])

  const change = (patch: { model?: string | null; effort?: LlmEffort | null }) =>
    setModelSettings(patch)
      .then((next) => {
        setSettings(next)
        setError(null)
      })
      .catch((failure: Error) => setError(failure.message))

  if (!settings) return <p className="text-sm text-muted-foreground">{error ?? "读取中…"}</p>

  const osModel = settings.models.find((model) => model.id === settings.default.model)?.label ?? settings.default.model

  const modelItems = [{ value: FOLLOW_OS, label: `跟随系统（${osModel}）` }, ...settings.models.map((model) => ({ value: model.id, label: `${model.label}（${model.hint}）` }))]
  const effortItems = [{ value: FOLLOW_OS, label: `跟随系统（${EFFORT_LABELS[settings.default.effort]}）` }, ...settings.efforts.map((effort) => ({ value: effort, label: EFFORT_LABELS[effort] }))]

  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm font-medium">
        模型
        <Select items={modelItems} value={settings.app.model ?? FOLLOW_OS} onValueChange={(value) => change({ model: value === FOLLOW_OS ? null : value })}>
          <SelectTrigger className="h-8 w-full" aria-label="模型">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FOLLOW_OS}>跟随系统（{osModel}）</SelectItem>
            {settings.models.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                {model.label}（{model.hint}）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        思考强度
        <Select
          items={effortItems}
          value={settings.app.effort ?? FOLLOW_OS}
          onValueChange={(value) =>
            change({
              effort: value === FOLLOW_OS ? null : (value as LlmEffort),
            })
          }
        >
          <SelectTrigger className="h-8 w-full" aria-label="思考强度">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FOLLOW_OS}>跟随系统（{EFFORT_LABELS[settings.default.effort]}）</SelectItem>
            {settings.efforts.map((effort) => (
              <SelectItem key={effort} value={effort}>
                {EFFORT_LABELS[effort]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          没有保存：{error}
        </p>
      )}
    </div>
  )
}
