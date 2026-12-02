import { useLayoutEffect, useRef } from "react"
import { FIELD_CLASS } from "@/lib/field-class"

const MIN_ROWS = 6
const MAX_ROWS = 16
const FALLBACK_LINE_PX = 20

interface TopicFieldProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
}

/** Grows with what is typed up to MAX_ROWS, then scrolls; still resizable by hand. */
export function TopicField({ value, onChange, placeholder }: TopicFieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const field = ref.current
    if (!field) return
    const style = getComputedStyle(field)
    const line = parseFloat(style.lineHeight) || FALLBACK_LINE_PX
    const chrome = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)
    field.style.height = "auto"
    const wanted = Math.max(field.scrollHeight + (parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)), line * MIN_ROWS + chrome)
    field.style.height = `${Math.min(wanted, line * MAX_ROWS + chrome)}px`
  }, [value])

  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">本次通话主题</span>
      <textarea
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={MIN_ROWS}
        placeholder={placeholder}
        className={`${FIELD_CLASS} resize-y`}
      />
    </label>
  )
}
