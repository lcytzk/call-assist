import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

interface Props {
  desktop: boolean
  pinned: boolean
  header: ReactNode
  pinnedBar: ReactNode
  alerts: ReactNode
  conversation: ReactNode
  reply: ReactNode
  context: ReactNode
}

/**
 * One viewport tall; only the regions inside scroll. The children of `main` keep their position
 * between modes so pinning never remounts the conversation (the unsent text stays).
 */
export function CallLayout({ desktop, pinned, header, pinnedBar, alerts, conversation, reply, context }: Props) {
  return (
    <div className="flex h-dvh min-h-0 flex-col gap-2 overflow-hidden p-2">
      {pinned ? pinnedBar : header}
      {!pinned && alerts}
      <main className={cn("min-h-0 flex-1", desktop ? "grid gap-2" : "flex flex-col gap-2", desktop && (pinned ? "grid-cols-[minmax(0,1fr)_minmax(24rem,34rem)]" : "grid-cols-[minmax(0,1fr)_25rem] xl:grid-cols-[minmax(0,1fr)_28rem]"))}>
        {!desktop && !pinned && <div className="max-h-[32svh] shrink-0 overflow-y-auto">{context}</div>}
        {conversation}
        {desktop && (
          <aside className="flex min-h-0 flex-col gap-2 overflow-y-auto">
            {reply}
            {!pinned && context}
          </aside>
        )}
      </main>
    </div>
  )
}
