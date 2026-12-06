import { Button } from "@workspace/ui/components/button"
import { type ReactNode, useEffect, useState } from "react"

const CONFIRM_MS = 3000

/** For what cannot be undone: the first click only arms the button for a moment. */
export function ConfirmButton({ label, confirmLabel, title, disabled, onConfirm }: { label: ReactNode; confirmLabel: string; title?: string; disabled?: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [armed])
  useEffect(() => {
    if (disabled) setArmed(false)
  }, [disabled])
  if (armed) {
    return (
      <Button
        variant="destructive"
        size="sm"
        onClick={() => {
          setArmed(false)
          onConfirm()
        }}
      >
        {confirmLabel}
      </Button>
    )
  }
  return (
    <Button variant="ghost" size="sm" title={title} disabled={disabled} onClick={() => setArmed(true)}>
      {label}
    </Button>
  )
}
