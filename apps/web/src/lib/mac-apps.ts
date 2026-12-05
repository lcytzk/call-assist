import type { MacApp } from "./mac-client"

export interface Option {
  value: string
  label: string
}

/** The user's pick, else the call app named by the backend's default prefix if it is running. */
export function resolveMacApp(saved: string | undefined, apps: MacApp[], defaultPrefix: string | undefined): string | undefined {
  if (saved) return saved
  if (!defaultPrefix) return undefined
  return apps.find((app) => app.bundleId.startsWith(defaultPrefix))?.bundleId
}

export function macAppName(apps: MacApp[], bundleId: string | undefined): string | undefined {
  if (!bundleId) return undefined
  return apps.find((app) => app.bundleId === bundleId)?.name ?? bundleId
}

export function macAppOptions(apps: MacApp[], selected: string | undefined): Option[] {
  const options = apps.map((app) => ({ value: app.bundleId, label: app.outputting ? `${app.name} · 正在出声` : app.name }))
  if (selected && !apps.some((app) => app.bundleId === selected)) options.unshift({ value: selected, label: `${selected} · 未运行` })
  return options
}

export function resolveMicUid(saved: string | undefined, inputs: { uid: string }[]): string | undefined {
  return inputs.find((device) => device.uid === saved)?.uid ?? inputs[0]?.uid
}
