import type { DevicesResponse } from "@api/types"
import { useEffect, useRef, useState } from "react"
import { PhoneLossTimer, phoneGone } from "@/lib/phone-loss"

interface Input {
  recording: boolean
  /** Phone mode; Mac mode never stops this way. */
  active: boolean
  devices: DevicesResponse | undefined
  serial: string | undefined
  stop: () => void
}

/** Stops the recording as the stop button would when the phone it started on stays gone; the notice stays until the next recording. */
export function usePhoneLossStop({ recording, active, devices, serial, stop }: Input): { lost: boolean; dismiss: () => void } {
  const [lost, setLost] = useState(false)
  const recordedSerial = useRef<string | undefined>(undefined)
  const stopRef = useRef(stop)
  const timer = useRef<PhoneLossTimer | undefined>(undefined)

  useEffect(() => {
    stopRef.current = stop
  }, [stop])
  useEffect(() => {
    timer.current = new PhoneLossTimer(() => {
      stopRef.current()
      setLost(true)
    })
    return () => timer.current?.cancel()
  }, [])
  useEffect(() => {
    if (!recording) recordedSerial.current = undefined
    else {
      recordedSerial.current ??= serial
      setLost(false)
    }
  }, [recording, serial])
  const gone = recording && active && phoneGone(devices, recordedSerial.current ?? serial)
  useEffect(() => {
    timer.current?.update(gone)
  }, [gone])

  return { lost, dismiss: () => setLost(false) }
}
