import { MAX_KEYTERM_LENGTH, MAX_KEYTERMS, usableKeyterms } from "@api/stt/keyterm-limits"
import { Pencil, Plus } from "lucide-react"
import { useState } from "react"
import { KeytermsHelp } from "@/components/keyterms-help"
import { FIELD_CLASS } from "@/lib/field-class"
import { parseKeyterms } from "@/lib/preferences"
import type { RecognizerId } from "@/lib/recognizers"

interface Props {
  text: string
  onChange: (value: string) => void
  recognizer?: RecognizerId
}

const LINK_BUTTON = "inline-flex items-center gap-1 rounded-md text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"

/** Set once and rarely changed, so it is chips (or one small button) until the user asks to edit. */
export function KeytermsRow({ text, onChange, recognizer }: Props) {
  const [editing, setEditing] = useState(false)
  const terms = parseKeyterms(text)
  const dropped = recognizer === "elevenlabs" ? usableKeyterms(terms).dropped : []

  return (
    <div className="flex flex-col gap-1">
      {editing ? (
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex items-center gap-1">
            <label htmlFor="keyterms" className="text-xs text-muted-foreground">
              关键词
            </label>
            <KeytermsHelp recognizer={recognizer} />
          </div>
          <input
            id="keyterms"
            autoFocus
            value={text}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => setEditing(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") setEditing(false)
            }}
            placeholder="店名、商品名，用逗号分隔"
            className={FIELD_CLASS}
          />
        </div>
      ) : (
        <div className="flex items-start gap-1.5">
          {terms.length === 0 ? (
            <button type="button" className={`${LINK_BUTTON} h-6`} onClick={() => setEditing(true)}>
              <Plus className="size-3.5" aria-hidden />
              关键词
            </button>
          ) : (
            <>
              <span className="mt-1 shrink-0 text-xs text-muted-foreground">关键词</span>
              <ul className="flex min-w-0 flex-1 flex-wrap gap-1" lang="ja">
                {terms.map((term, index) => (
                  <li key={`${index}:${term}`} className="rounded-md bg-muted px-1.5 py-0.5 text-xs break-all">
                    {term}
                  </li>
                ))}
              </ul>
              <button type="button" aria-label="编辑关键词" className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setEditing(true)}>
                <Pencil className="size-3.5" aria-hidden />
              </button>
            </>
          )}
          <KeytermsHelp recognizer={recognizer} />
        </div>
      )}
      {dropped.length > 0 && <p className="text-xs break-words text-muted-foreground">ElevenLabs 没有使用（超过 {MAX_KEYTERM_LENGTH} 字或多于 {MAX_KEYTERMS} 个）：{dropped.join("、")}</p>}
    </div>
  )
}
