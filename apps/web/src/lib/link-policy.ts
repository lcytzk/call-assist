export interface PageState {
  visible: boolean
  recording: boolean
  /** The backend gave the phone link to another page and this one has not taken it back. */
  replaced: boolean
}

/** A hidden page never takes the link by itself; pressing 开始 (a recording open) always may. */
export function mayOpenLink(page: Pick<PageState, "visible">, record: boolean): boolean {
  return record || page.visible
}

export function shouldRetakeLink(page: PageState): boolean {
  return page.visible && page.replaced && !page.recording
}

/** Losing the link in the middle of a call is worth a banner; losing it while idle is not. */
export function showReplacedError(wasRecording: boolean): boolean {
  return wasRecording
}
