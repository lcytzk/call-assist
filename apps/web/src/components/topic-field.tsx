import { type ReactNode, useLayoutEffect, useRef } from "react"
import { FIELD_CLASS } from "@/lib/field-class"

const DEFAULT_MIN_ROWS = 6
const MAX_ROWS = 16
const FALLBACK_LINE_PX = 20
const FIELD_ID = "call-topic"

interface TopicFieldProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
  recording: boolean
  minRows?: number
  /** Buttons beside the title. */
  actions?: ReactNode
}

/** Grows with what is typed up to MAX_ROWS, then scrolls; still resizable by hand. */
export function TopicField({ value, onChange, placeholder, recording, minRows = DEFAULT_MIN_ROWS, actions }: TopicFieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const field = ref.current
    if (!field) return
    const style = getComputedStyle(field)
    const line = parseFloat(style.lineHeight) || FALLBACK_LINE_PX
    const chrome = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)
    field.style.height = "auto"
    const wanted = Math.max(field.scrollHeight + (parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)), line * minRows + chrome)
    field.style.height = `${Math.min(wanted, line * MAX_ROWS + chrome)}px`
  }, [value, minRows])

  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex min-h-8 items-center gap-2">
        <label htmlFor={FIELD_ID} className="flex items-baseline gap-2">
          <span className="font-medium">本次通话主题</span>
          {recording && <span className="text-xs text-muted-foreground">通话中可以改，从下一次回复起生效</span>}
        </label>
        <span className="flex-1" />
        {actions}
      </div>
      <textarea
        id={FIELD_ID}
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={minRows}
        placeholder={placeholder}
        className={`${FIELD_CLASS} resize-y`}
      />
    </div>
  )
}
