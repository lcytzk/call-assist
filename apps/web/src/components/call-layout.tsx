import { cn } from "@workspace/ui/lib/utils"
import type { SerializedDockview } from "dockview-react"
import type { ReactNode } from "react"
import { DockArea } from "@/components/dock-area"
import { useWide } from "@/hooks/use-desktop"

interface Props {
  desktop: boolean
  pinned: boolean
  header: ReactNode
  pinnedBar: ReactNode
  alerts: ReactNode
  switches: ReactNode
  conversation: ReactNode
  reply: ReactNode | undefined
  opening: ReactNode
  phrases: ReactNode
  topic: ReactNode
  words: ReactNode
  dockLayout: SerializedDockview | undefined
  onDockLayoutChange: (layout: SerializedDockview | undefined) => void
  dockResetCount: number
}

function ContextCard({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2 rounded-xl border bg-card p-2.5">{children}</div>
}

/**
 * One viewport tall; only the regions inside scroll. On a desktop the panels sit in a dock the user
 * arranges; pinned or on a phone the layout is fixed.
 */
export function CallLayout({ desktop, pinned, header, pinnedBar, alerts, switches, conversation, reply, opening, phrases, topic, words, dockLayout, onDockLayoutChange, dockResetCount }: Props) {
  const wide = useWide()
  const docked = desktop && !pinned
  return (
    <div className="flex h-dvh min-h-0 flex-col gap-2 overflow-hidden p-2">
      {pinned ? pinnedBar : header}
      {!pinned && alerts}
      <main
        className={cn(
          "min-h-0 flex-1",
          !desktop && "flex flex-col gap-2",
          desktop && pinned && "grid grid-rows-[minmax(0,1fr)] gap-2 grid-cols-[minmax(0,1fr)_minmax(24rem,34rem)]",
        )}
      >
        {docked ? (
          <div className="flex h-full min-h-0 gap-2">
            <div className="min-w-0 flex-1">
              <DockArea
                nodes={{ conversation, ...(reply && { reply }), phrases, topic, opening, words }}
                wide={wide}
                saved={dockLayout}
                onChange={onDockLayoutChange}
                resetCount={dockResetCount}
              />
            </div>
            {switches}
          </div>
        ) : (
          <>
            {!desktop && !pinned && (
              <div className="max-h-[32svh] shrink-0 overflow-y-auto">
                <ContextCard>
                  {topic}
                  {opening}
                  {phrases}
                  {words}
                </ContextCard>
              </div>
            )}
            {conversation}
            {desktop && (
              <aside className="flex min-h-0 flex-col gap-2">
                {reply && <div className="flex min-h-0 shrink-0 flex-col">{reply}</div>}
                <div className="flex min-h-0 flex-col">{phrases}</div>
              </aside>
            )}
          </>
        )}
      </main>
    </div>
  )
}
