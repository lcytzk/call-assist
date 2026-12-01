import type { SourceId } from "@api/types"
import { Button } from "@workspace/ui/components/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { cn } from "@workspace/ui/lib/utils"
import { Mic } from "lucide-react"
import type { MicDevice } from "@/hooks/use-mic-devices"
import { SOURCES } from "@/lib/sources"

interface Props {
  source: SourceId
  onSourceChange(source: SourceId): void
  disabled: boolean
  phoneReady: boolean
  mics: MicDevice[]
  micDeviceId?: string
  onMicChange(deviceId: string): void
  micLabelsHidden: boolean
  onGrantMic(): void
  micGrantError?: string
}

const DEFAULT_MIC = "default"

export function SourcePanel(props: Props) {
  const { source, onSourceChange, disabled, phoneReady, mics, micDeviceId, onMicChange, micLabelsHidden, onGrantMic, micGrantError } = props
  const micItems = Object.fromEntries([[DEFAULT_MIC, "系统默认输入"], ...mics.map((mic) => [mic.deviceId, mic.label])])

  return (
    <div role="radiogroup" aria-label="对方声音来源" className="flex flex-col gap-1">
      {SOURCES.map((info) => {
        const selected = info.id === source
        const unavailable = info.needsPhone && !phoneReady
        return (
          <div key={info.id}>
            <button
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onSourceChange(info.id)}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed",
                selected ? "border-primary/60 bg-muted" : "border-transparent hover:bg-muted/60",
                disabled && !selected && "opacity-50",
              )}
            >
              <span
                className={cn(
                  "mt-1 grid size-3.5 shrink-0 place-items-center rounded-full border",
                  selected ? "border-primary" : "border-muted-foreground/50",
                )}
                aria-hidden
              >
                {selected && <span className="size-1.5 rounded-full bg-primary" />}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-sm font-medium", unavailable && "text-muted-foreground")}>{info.label}</span>
                <span className="block text-xs leading-snug text-muted-foreground">{info.hint}</span>
              </span>
            </button>
            {selected && info.id === "mac-input" && (
              <div className="mt-1 flex flex-col gap-1.5 px-3 pb-1 pl-9">
                <div className="flex items-center gap-2">
                  <Mic className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <Select
                    value={micDeviceId ?? DEFAULT_MIC}
                    onValueChange={(value) => value && onMicChange(value)}
                    items={micItems}
                    disabled={disabled}
                  >
                    <SelectTrigger size="sm" className="min-w-0 flex-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={DEFAULT_MIC}>系统默认输入</SelectItem>
                      {mics
                        .filter((mic) => mic.deviceId !== DEFAULT_MIC)
                        .map((mic) => (
                          <SelectItem key={mic.deviceId} value={mic.deviceId}>
                            {mic.label}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                {micLabelsHidden && (
                  <Button variant="outline" size="xs" className="self-start" onClick={onGrantMic} disabled={disabled}>
                    授权麦克风以显示设备名
                  </Button>
                )}
                {micGrantError && <p className="text-xs text-destructive">{micGrantError}</p>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
