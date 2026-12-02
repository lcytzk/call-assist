import type { HeardCorrection } from "@api/types"

/** Set apart from the recognised text above it: this is the model's guess, not what the recogniser heard. */
export function HeardLine({ heard }: { heard?: HeardCorrection }) {
  if (!heard) return null
  return (
    <p className="rounded-md bg-amber-500/10 px-2 py-1 text-xs break-words text-amber-800 dark:text-amber-200">
      <span className="font-medium">识别可能有误，推测为：</span>
      <span lang="ja">{heard.ja}</span>
      {heard.zh && <span className="ml-3">{heard.zh}</span>}
    </p>
  )
}
