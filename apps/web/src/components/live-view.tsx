import { cn } from "@workspace/ui/lib/utils"
import { useEffect, useRef } from "react"
import type { ServerMessage } from "@api/types"
import { formatDb, formatGainDb, formatLevelDb } from "@/lib/format"
import type { LevelMeter } from "@/lib/level-meter"
import { toDbfs } from "@/lib/pcm"
import type { WaveformBuffer } from "@/lib/waveform"

const METER_FLOOR_DB = -60

export function meterPercent(linear: number): number {
  const db = toDbfs(linear)
  return Math.max(0, Math.min(100, ((db - METER_FLOOR_DB) / -METER_FLOOR_DB) * 100))
}

export function meterColor(db: number): string {
  if (db > -3) return "var(--destructive)"
  if (db > -12) return "oklch(0.8 0.16 80)"
  return "oklch(0.72 0.15 155)"
}

interface Props {
  meter: LevelMeter
  waveform: WaveformBuffer
  levels?: Extract<ServerMessage, { type: "levels" }>
  autoGain: boolean
  active: boolean
}

const ROW_LABELS = { rms: "RMS", peak: "峰值" } as const

interface Row {
  fill: HTMLDivElement | null
  hold: HTMLDivElement | null
  text: HTMLSpanElement | null
}

export function LiveView({ meter, waveform, levels, autoGain, active }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rows = useRef<Record<"rms" | "peak", Row>>({
    rms: { fill: null, hold: null, text: null },
    peak: { fill: null, hold: null, text: null },
  })

  useEffect(() => {
    if (!active) return

    const canvas = canvasRef.current!
    const context = canvas.getContext("2d")!
    let frame = 0

    const resize = () => {
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio))
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()

    const draw = (now: number) => {
      meter.advance(now)
      paintMeter(rows.current.rms, meter.rms, undefined)
      paintMeter(rows.current.peak, meter.peak, meter.heldPeak)
      paintWaveform(context, canvas, waveform)
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [active, meter, waveform])

  return (
    <div className="grid gap-2 md:grid-cols-2 md:items-center md:gap-4">
      <div className="flex flex-col gap-1">
        {(["rms", "peak"] as const).map((key) => (
          <div key={key} className="flex items-center gap-2 text-xs">
            <span className="w-8 shrink-0 text-muted-foreground">{ROW_LABELS[key]}</span>
            <div className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <div ref={(node) => void (rows.current[key].fill = node)} className="h-full rounded-full" style={{ width: 0 }} />
              {key === "peak" && (
                <div ref={(node) => void (rows.current[key].hold = node)} className="absolute top-0 h-full w-0.5 bg-foreground/70" style={{ left: 0 }} />
              )}
            </div>
            <span ref={(node) => void (rows.current[key].text = node)} className="w-[4.5rem] shrink-0 text-right tabular-nums text-muted-foreground">
              -∞ dBFS
            </span>
          </div>
        ))}
        <p className="text-xs tabular-nums text-muted-foreground">
          {levels
            ? autoGain
              ? `原始 ${formatLevelDb(levels.rawRmsDb)} dB · 放大 ${formatGainDb(levels.gainDb)} dB`
              : `原始 ${formatLevelDb(levels.rawRmsDb)} dB · 自动放大已关`
            : "原始 — · 放大 —"}
        </p>
      </div>
      <canvas ref={canvasRef} className="h-14 w-full rounded-lg bg-muted/50 text-primary" aria-label="实时波形" />
    </div>
  )
}

/** A thin level bar for the call bar; it advances the meter itself because the full view may be folded away. */
export function MiniMeter({ meter, className }: { meter: LevelMeter; className?: string }) {
  const fill = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let frame = 0
    const draw = (now: number) => {
      meter.advance(now)
      if (fill.current) {
        fill.current.style.width = `${meterPercent(meter.rms)}%`
        fill.current.style.backgroundColor = meterColor(toDbfs(meter.rms))
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [meter])
  return (
    <div className={cn("min-w-0 flex-1 overflow-hidden rounded-full bg-muted", className)} aria-hidden>
      <div ref={fill} className="h-full rounded-full" style={{ width: 0 }} />
    </div>
  )
}

function paintMeter(row: Row, level: number, held: number | undefined): void {
  if (!row.fill || !row.text) return
  const db = toDbfs(level)
  row.fill.style.width = `${meterPercent(level)}%`
  row.fill.style.backgroundColor = meterColor(db)
  row.text.textContent = `${formatDb(held === undefined ? db : toDbfs(held))} dBFS`
  if (row.hold && held !== undefined) row.hold.style.left = `calc(${meterPercent(held)}% - 2px)`
}

function paintWaveform(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, waveform: WaveformBuffer): void {
  const { width, height } = canvas
  context.clearRect(0, 0, width, height)
  const color = getComputedStyle(canvas).color
  context.strokeStyle = color
  context.globalAlpha = 0.25
  context.lineWidth = 1
  context.beginPath()
  context.moveTo(0, height / 2)
  context.lineTo(width, height / 2)
  context.stroke()
  context.globalAlpha = 1

  const ratio = window.devicePixelRatio || 1
  context.lineWidth = Math.max(1, ratio)
  const columnWidth = width / waveform.columns
  const offset = waveform.columns - waveform.filled
  context.beginPath()
  for (let i = 0; i < waveform.filled; i++) {
    const column = waveform.column(i)!
    const x = (offset + i + 0.5) * columnWidth
    const top = height / 2 - column.max * (height / 2)
    const bottom = height / 2 - column.min * (height / 2)
    context.moveTo(x, top)
    context.lineTo(x, Math.max(bottom, top + 1))
  }
  context.stroke()
}
