import type { InjectionStatus } from "@api/speak/types"

export type InjectionView = { kind: "idle" | "connecting" | "connected" } | { kind: "error"; message: string }

export const INJECTION_TEXT: Record<InjectionView["kind"], string> = { idle: "未在通话", connecting: "接入中", connected: "已接入", error: "出错" }

/** The backend's injection state as the one word the top bar shows. */
export function injectionView(status: InjectionStatus | undefined): InjectionView {
  if (!status || status.state === "off") return { kind: "idle" }
  if (status.state === "error") return { kind: "error", message: status.message ?? "注入出错" }
  return { kind: status.state === "ready" ? "connecting" : "connected" }
}
