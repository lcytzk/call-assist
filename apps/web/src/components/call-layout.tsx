import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"
import { ColumnResizer } from "@/components/column-resizer"
import { useWide } from "@/hooks/use-desktop"
import { useColumnResize } from "@/hooks/use-column-resize"
import type { ColumnSizes } from "@/lib/column-sizes"

const HANDLE_LABELS = {
  two: ["调整对话与右栏的宽度"],
  three: ["调整对话与通话中要看的宽度", "调整通话中要看的与准备工作的宽度"],
}

interface Props {
  desktop: boolean
  pinned: boolean
  header: ReactNode
  pinnedBar: ReactNode
  alerts: ReactNode
  conversation: ReactNode
  reply: ReactNode
  opening: ReactNode
  phrases: ReactNode
  topic: ReactNode
  words: ReactNode
  columnSizes: ColumnSizes
  onColumnSizesChange: (sizes: ColumnSizes) => void
}

/**
 * One viewport tall; only the regions inside scroll. The children of `main` keep their position
 * between modes so pinning never remounts the conversation (the unsent text stays).
 */
function ContextCard({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2 rounded-xl border bg-card p-2.5">{children}</div>
}

export function CallLayout({ desktop, pinned, header, pinnedBar, alerts, conversation, reply, opening, phrases, topic, words, columnSizes, onColumnSizesChange }: Props) {
  const wide = useWide()
  const layout = wide ? "three" : "two"
  const resizable = desktop && !pinned
  const stackedContext = resizable && !wide
  const { attachContainer, ...resize } = useColumnResize({ layout, enabled: resizable, sizes: columnSizes, onCommit: onColumnSizesChange })
  return (
    <div className="flex h-dvh min-h-0 flex-col gap-2 overflow-hidden p-2">
      {pinned ? pinnedBar : header}
      {!pinned && alerts}
      <main
        ref={attachContainer}
        style={resizable ? { gridTemplateColumns: resize.template } : undefined}
        className={cn(
          "min-h-0 flex-1",
          !desktop && "flex flex-col gap-2",
          desktop && "grid grid-rows-[minmax(0,1fr)]",
          desktop && pinned && "gap-2",
          desktop && pinned && "grid-cols-[minmax(0,1fr)_minmax(24rem,34rem)]",
        )}
      >
        {!desktop && !pinned && (
          <div className="max-h-[32svh] shrink-0 overflow-y-auto">
            <div className="flex flex-col gap-2">
              {opening}
              <ContextCard>
                {topic}
                {phrases}
                {words}
              </ContextCard>
            </div>
          </div>
        )}
        {conversation}
        {desktop && (
          <aside className="flex min-h-0 flex-col gap-2">
            <div className="flex max-h-[36dvh] min-h-0 shrink-0 flex-col">{opening}</div>
            <div className="flex min-h-0 shrink-0 flex-col">{reply}</div>
            {stackedContext ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
                <div className="flex shrink-0 flex-col">{phrases}</div>
                <ContextCard>
                  {topic}
                  {words}
                </ContextCard>
              </div>
            ) : (
              <div className="flex min-h-0 flex-col">{phrases}</div>
            )}
          </aside>
        )}
        {desktop && !pinned && wide && (
          <div className="min-h-0 overflow-y-auto">
            <ContextCard>
              {topic}
              {words}
            </ContextCard>
          </div>
        )}
        {resizable &&
          Array.from({ length: resize.handleCount }, (_, boundary) => (
            <ColumnResizer key={`${layout}-${boundary}`} label={HANDLE_LABELS[layout][boundary]} column={2 * boundary + 2} {...resize.handleProps(boundary)} />
          ))}
      </main>
    </div>
  )
}
