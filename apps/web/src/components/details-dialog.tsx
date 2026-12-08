import { Dialog, DialogContent, DialogTitle } from "@workspace/ui/components/dialog"
import type { ReactNode } from "react"
import { MetersCard } from "@/components/meters-card"
import { StatusPanel } from "@/components/status-panel"
import type { CapturePhase, useCapture } from "@/hooks/use-capture"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  capture: ReturnType<typeof useCapture>
  phase: CapturePhase
  phoneConnected: boolean
  onMac: boolean
  autoGain: boolean
  showWaveform: boolean
  status: ReactNode
}

/** The audio meters, counters and logs that the call screen does not need while talking. */
export function DetailsDialog({ open, onOpenChange, capture, phase, phoneConnected, onMac, autoGain, showWaveform, status }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>详情</DialogTitle>
        <StatusPanel phase={phase} speaking={capture.speaking} phoneConnected={phoneConnected} onMac={onMac} />
        {status}
        <MetersCard capture={capture} autoGain={autoGain} showWaveform={showWaveform} />
        <p className="text-xs text-muted-foreground">只录对方的声音。</p>
      </DialogContent>
    </Dialog>
  )
}
