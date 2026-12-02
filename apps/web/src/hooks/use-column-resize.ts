import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useState } from "react"
import {
  COLUMN_COUNT,
  COLUMN_MIN_REM,
  type ColumnLayout,
  type ColumnSizes,
  DEFAULT_TEMPLATE,
  dragBoundary,
  fitMins,
  fractionsTemplate,
  toFractions,
} from "@/lib/column-sizes"

const KEY_STEP_PX = 16
const KEY_STEP_SHIFT_PX = 64

interface Options {
  layout: ColumnLayout
  enabled: boolean
  sizes: ColumnSizes
  onCommit: (sizes: ColumnSizes) => void
}

interface Drag {
  boundary: number
  startX: number
  startWidths: number[]
}

function rootFontPx() {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
}

/** Resolved width of each content column; the handle columns sit between them. */
function measureColumns(container: HTMLElement): number[] | undefined {
  const tracks = getComputedStyle(container).gridTemplateColumns.split(" ").map(parseFloat)
  const widths = tracks.filter((_, index) => index % 2 === 0)
  return widths.length > 0 && widths.every((width) => width > 0) ? widths : undefined
}

export function useColumnResize({ layout, enabled, sizes, onCommit }: Options) {
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [live, setLive] = useState(sizes)
  const [widths, setWidths] = useState<number[]>()
  const [drag, setDrag] = useState<Drag>()
  const count = COLUMN_COUNT[layout]
  const minsRem = COLUMN_MIN_REM[layout]

  const measure = useCallback(() => setWidths(container ? measureColumns(container) : undefined), [container])

  useEffect(() => {
    if (!enabled || !container) return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [enabled, container, layout, measure])

  const minsPx = (total: number) => fitMins(
    minsRem.map((rem) => rem * rootFontPx()),
    total,
  )

  const apply = (next: number[]) => {
    setWidths(next)
    setLive((current) => ({ ...current, [layout]: toFractions(next) }))
  }

  const commit = (fractions: number[] | undefined) => onCommit({ ...live, [layout]: fractions })

  const move = (start: number[], boundary: number, deltaPx: number) => {
    const total = start.reduce((sum, width) => sum + width, 0)
    const next = dragBoundary(start, boundary, deltaPx, minsPx(total))
    apply(next)
    return next
  }

  const reset = () => {
    setLive((current) => ({ ...current, [layout]: undefined }))
    onCommit({ ...live, [layout]: undefined })
    requestAnimationFrame(measure)
  }

  const handleProps = (boundary: number) => ({
    dragging: drag?.boundary === boundary,
    valueNow: widths ? Math.round((widths[boundary] / widths.reduce((sum, width) => sum + width, 0)) * 100) : undefined,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const startWidths = container && measureColumns(container)
      if (!startWidths || event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      setDrag({ boundary, startX: event.clientX, startWidths })
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (drag?.boundary !== boundary) return
      move(drag.startWidths, boundary, event.clientX - drag.startX)
    },
    onPointerUp: () => {
      setDrag(undefined)
      if (drag?.boundary === boundary) commit(live[layout])
    },
    onDoubleClick: reset,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const start = container && measureColumns(container)
      if (!start) return
      const step = event.shiftKey ? KEY_STEP_SHIFT_PX : KEY_STEP_PX
      const delta = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0
      if (delta === 0) return
      event.preventDefault()
      commit(toFractions(move(start, boundary, delta)))
    },
  })

  const fractions = live[layout]
  return {
    attachContainer: setContainer,
    template: fractions ? fractionsTemplate(fractions, minsRem) : DEFAULT_TEMPLATE[layout],
    handleCount: count - 1,
    handleProps,
  }
}
