import { cn } from "@workspace/ui/lib/utils"
import type { KeyboardEvent, PointerEvent } from "react"

interface Props {
  label: string
  column: number
  dragging: boolean
  valueNow?: number
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onPointerMove: (event: PointerEvent<HTMLElement>) => void
  onPointerUp: () => void
  onDoubleClick: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

/** Sits in the narrow grid column between two panels; the hit area reaches into the panels on both sides. */
export function ColumnResizer({ label, column, dragging, valueNow, ...handlers }: Props) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={valueNow}
      tabIndex={0}
      title="拖动调整宽度，双击恢复默认"
      style={{ gridColumn: column, gridRow: 1 }}
      onPointerCancel={handlers.onPointerUp}
      {...handlers}
      className="group relative z-10 cursor-col-resize touch-none select-none outline-none"
    >
      <span className="absolute inset-y-0 -inset-x-1.5" />
      <span
        className={cn(
          "absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary",
          dragging && "bg-primary",
        )}
      />
      <span
        className={cn(
          "absolute top-1/2 left-1/2 flex h-9 w-2.5 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-1 rounded-full border bg-card opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100",
          dragging && "opacity-100",
        )}
      >
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-0.5 rounded-full bg-muted-foreground" />
        ))}
      </span>
    </div>
  )
}
