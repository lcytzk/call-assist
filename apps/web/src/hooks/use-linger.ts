import { useEffect, useRef, useState } from "react"
import { Linger } from "@/lib/linger"

export function useLinger(value: boolean, ms: number): boolean {
  const [held, setHeld] = useState(value)
  const linger = useRef<Linger | undefined>(undefined)
  useEffect(() => {
    linger.current = new Linger(value, ms, setHeld)
    return () => linger.current?.dispose()
  }, [ms])
  useEffect(() => {
    linger.current?.set(value)
  }, [value])
  return value || held
}
