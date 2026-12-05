import { AppWindow, TriangleAlert } from "lucide-react"
import { StatusDot } from "@/components/switch-rows"
import type { MacAppStatus } from "@/lib/mac-app-status"

/** The Mac app in the header, where the phone would be. */
export function MacAppBadge({ status }: { status: MacAppStatus }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-sm" role="status" title={status.text}>
      <AppWindow className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <StatusDot tone={status.tone} />
      <span className="max-w-72 truncate">{status.text}</span>
    </div>
  )
}

export function MacAppAlert({ status }: { status: MacAppStatus }) {
  if (!status.hint) return null
  return (
    <p role="status" className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs leading-snug text-amber-800 dark:text-amber-200">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{status.hint}</span>
    </p>
  )
}
