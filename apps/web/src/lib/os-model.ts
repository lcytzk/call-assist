import { getModelSettings, setModelSettings } from "./llm"

const FLAG = "call-assist.os-model-defaults"

/**
 * For the OS's Claude the reply wants the fastest setting: sonnet at the lowest effort. Set once, so a
 * later choice in 设置 (including 「跟随系统」) is not overwritten.
 */
export async function applyLatencyDefaults(): Promise<void> {
  try {
    if (localStorage.getItem(FLAG)) return
    const settings = await getModelSettings()
    if (!settings.app.model && !settings.app.effort) {
      const model = settings.models.find((candidate) => candidate.id === "sonnet")?.id
      await setModelSettings({
        ...(model ? { model } : {}),
        effort: settings.efforts[0],
      })
    }
    localStorage.setItem(FLAG, "1")
  } catch {
    // the settings endpoint answers even when calls are off; anything else just leaves the OS default
  }
}
