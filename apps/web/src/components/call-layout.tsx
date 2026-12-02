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
      <main
        className={cn(
          "min-h-0 flex-1",
          !desktop && "flex flex-col gap-2",
          desktop && "grid grid-rows-[minmax(0,1fr)] gap-2",
          desktop && pinned && "grid-cols-[minmax(0,1fr)_minmax(24rem,34rem)]",
          desktop && !pinned && "grid-cols-[minmax(0,1fr)_25rem] xl:grid-cols-[minmax(26rem,1fr)_minmax(24rem,1fr)_minmax(22rem,0.9fr)]",
        )}
      >
        {!desktop && !pinned && <div className="max-h-[32svh] shrink-0 overflow-y-auto">{context}</div>}
        {conversation}
        {desktop && (
          <aside className={cn("flex min-h-0 flex-col gap-2", !pinned && "xl:contents")}>
            <div className={cn("flex min-h-0 flex-col", pinned ? "flex-1" : "shrink-0")}>{reply}</div>
            {!pinned && <div className="min-h-0 flex-1 overflow-y-auto">{context}</div>}
          </aside>
        )}
      </main>
    </div>
  )
}
