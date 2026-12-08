import { useCallback, useEffect, useRef, useState } from "react"
import { type AudioDevicesResponse, type MacAppsResponse, macClient, type VirtualMicStatus } from "@/lib/mac-client"
import { resolveMicUid } from "@/lib/mac-apps"

const APPS_POLL_MS = 8000
const DEVICES_POLL_MS = 10_000
const MIC_POLL_MS = 3000
const NEVER_SKIP = () => false

function usePolled<T>(load: () => Promise<T>, active: boolean, intervalMs: number, skipTick: () => boolean = NEVER_SKIP) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setData(await load())
      setError(undefined)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setLoading(false)
    }
  }, [load])

  useEffect(() => {
    if (!active) return
    const first = setTimeout(() => void refresh(), 0)
    const timer = setInterval(() => document.visibilityState === "visible" && !skipTick() && void refresh(), intervalMs)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [active, intervalMs, refresh, skipTick])

  return { data, setData, error, loading, refresh }
}

/** The apps with audio on this Mac; listing them starts a helper process, so it pauses during a recording. */
export function useMacApps(enabled: boolean, paused: () => boolean) {
  const { data, error, loading, refresh } = usePolled<MacAppsResponse>(macClient.apps, enabled, APPS_POLL_MS, paused)
  return { apps: data?.apps ?? [], defaultPrefix: data?.defaultBundlePrefix, error, loading, refresh }
}

export interface VirtualMicChoice {
  micUid?: string
  outUid?: string
}

/** The backend forgets its microphone and device choice on restart, so the saved choice is sent again once the devices are known. */
export function useVirtualMic(enabled: boolean, recording: boolean, saved: VirtualMicChoice | undefined, onChoose: (choice: VirtualMicChoice) => void) {
  const configured = Boolean(saved?.micUid || saved?.outUid)
  const polling = enabled && configured
  const devices = usePolled<AudioDevicesResponse>(macClient.devices, polling, DEVICES_POLL_MS)
  const status = usePolled<VirtualMicStatus>(macClient.virtualMic, polling && recording, MIC_POLL_MS)
  const { setData: setStatus } = status
  const micUid = resolveMicUid(saved?.micUid, devices.data?.inputs ?? [])
  const outUid = saved?.outUid
  const backend = status.data?.config
  const active = status.data?.state === "running" || status.data?.state === "starting"
  const activeRef = useRef(active)
  const lastSent = useRef("")
  useEffect(() => {
    activeRef.current = active
  }, [active])

  const configure = useCallback(
    async (change: VirtualMicChoice & { active?: boolean }) => {
      try {
        setStatus(await macClient.configureVirtualMic(change))
      } catch (failure) {
        setStatus((current) => ({ state: "error", config: current?.config ?? {}, message: (failure as Error).message }))
      }
    },
    [setStatus],
  )

  const inSync = !backend || ((micUid ?? undefined) === backend.micUid && outUid === backend.outUid)
  useEffect(() => {
    if (inSync) lastSent.current = ""
    const wanted = `${micUid}|${outUid}`
    if (!enabled || !devices.data || !backend || inSync || lastSent.current === wanted) return
    lastSent.current = wanted
    void configure({ micUid: micUid ?? "", outUid: outUid ?? "", active: activeRef.current })
  }, [enabled, devices.data, backend, inSync, micUid, outUid, configure])

  return {
    devices: devices.data,
    devicesError: devices.error,
    status: status.data,
    micUid,
    outUid,
    active,
    refresh: devices.refresh,
    chooseMic: (uid: string) => onChoose({ micUid: uid, outUid }),
    chooseOut: (uid: string) => onChoose({ micUid, outUid: uid || undefined }),
    setActive: (on: boolean) => configure({ active: on }),
  }
}
