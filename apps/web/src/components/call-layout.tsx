import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"
import { ColumnResizer } from "@/components/column-resizer"
import { useWide } from "@/hooks/use-desktop"
import { useColumnResize } from "@/hooks/use-column-resize"
import type { ColumnSizes } from "@/lib/column-sizes"

const HANDLE_LABELS = {
  two: ["调整对话与右栏的宽度"],
  three: ["调整对话与建议回复的宽度", "调整建议回复与准备工作的宽度"],
}

interface Props {
  desktop: boolean
  pinned: boolean
  header: ReactNode
  pinnedBar: ReactNode
  alerts: ReactNode
  conversation: ReactNode
  reply: ReactNode
  context: ReactNode
  columnSizes: ColumnSizes
  onColumnSizesChange: (sizes: ColumnSizes) => void
}

/**
 * One viewport tall; only the regions inside scroll. The children of `main` keep their position
 * between modes so pinning never remounts the conversation (the unsent text stays).
 */
export function CallLayout({ desktop, pinned, header, pinnedBar, alerts, conversation, reply, context, columnSizes, onColumnSizesChange }: Props) {
  const layout = useWide() ? "three" : "two"
  const resizable = desktop && !pinned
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
        {!desktop && !pinned && <div className="max-h-[32svh] shrink-0 overflow-y-auto">{context}</div>}
        {conversation}
        {desktop && (
          <aside className={cn("flex min-h-0 flex-col gap-2", !pinned && "xl:contents")}>
            <div className={cn("flex min-h-0 flex-col", pinned ? "flex-1" : "shrink-0")}>{reply}</div>
            {!pinned && <div className="min-h-0 flex-1 overflow-y-auto">{context}</div>}
          </aside>
        )}
        {resizable &&
          Array.from({ length: resize.handleCount }, (_, boundary) => (
            <ColumnResizer key={`${layout}-${boundary}`} label={HANDLE_LABELS[layout][boundary]} column={2 * boundary + 2} {...resize.handleProps(boundary)} />
          ))}
      </main>
    </div>
  )
}
