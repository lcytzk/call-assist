export type DashscopeRegion = "intl" | "cn"

export const DASHSCOPE_REGIONS: Record<DashscopeRegion, { url: string; label: string }> = {
  intl: { url: "wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime", label: "国际（新加坡）" },
  cn: { url: "wss://dashscope.aliyuncs.com/api-ws/v1/realtime", label: "中国大陆（北京）" },
}

export const DASHSCOPE_REGION_ORDER: DashscopeRegion[] = ["intl", "cn"]

export function parseDashscopeRegion(value: string | undefined): DashscopeRegion | undefined {
  return value === "intl" || value === "cn" ? value : undefined
}
