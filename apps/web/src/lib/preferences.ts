const KEY = "call-assist.preferences"

export interface Preferences {
  source?: string
  serial?: string
  micDeviceId?: string
}

export function loadPreferences(): Preferences {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Preferences
  } catch {
    return {}
  }
}

export function savePreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences))
  } catch {
    // private windows and blocked storage just forget the choice
  }
}
