import type { Reading, ReadingChunk } from "@api/kana/types"
import { Fragment, useState } from "react"
import { cn } from "@workspace/ui/lib/utils"

const NEEDS_RUBY = /[㐀-鿿0-9０-９々]/

function alternatives(chunk: ReadingChunk): string {
  return chunk.alts?.length ? `「${chunk.t}」也可能读作：${chunk.alts.join("、")}` : ""
}

interface Props {
  reading?: Reading
  className?: string
}

/**
 * The kana line. A reading that depends on context is underlined with dots (tap it to see the
 * others); a word the dictionary cannot read stays as written, marked 读音未知.
 */
export function ReadingLine({ reading, className }: Props) {
  const [open, setOpen] = useState<number>()
  if (!reading?.chunks.length) return null
  const selected = open === undefined ? undefined : reading.chunks[open]
  return (
    <div className="flex flex-col gap-0.5">
      <p className={cn("leading-relaxed break-words", className)} lang="ja">
        {reading.chunks.map((chunk, index) => (
          <Fragment key={index}>
            {chunk.space && index > 0 ? " " : ""}
            {chunk.mark === "heteronym" ? (
              <button
                type="button"
                title={alternatives(chunk)}
                aria-label={alternatives(chunk)}
                onClick={() => setOpen(open === index ? undefined : index)}
                className="cursor-help rounded-sm underline decoration-amber-500 decoration-dotted decoration-2 underline-offset-[6px] focus-visible:outline-2"
              >
                {chunk.k}
              </button>
            ) : chunk.mark === "unknown" ? (
              <span className="border-b-2 border-dashed border-destructive/70 text-destructive" title="词典里没有这个词的读音">
                {chunk.t}
                <sup className="ml-0.5 text-[0.4em] font-normal">读音未知</sup>
              </span>
            ) : chunk.source === "symbol" ? (
              chunk.t
            ) : (
              chunk.k
            )}
          </Fragment>
        ))}
      </p>
      {selected && <p className="text-xs text-amber-700 dark:text-amber-400">{alternatives(selected)}</p>}
    </div>
  )
}

/** The sentence as written, with the reading above each word that has kanji or digits. */
export function RubyLine({ reading, className }: Props) {
  if (!reading?.chunks.length) return null
  return (
    <p className={cn("leading-[2.1] break-words", className)} lang="ja">
      {reading.chunks.map((chunk, index) =>
        chunk.k && NEEDS_RUBY.test(chunk.t) && chunk.source !== "symbol" ? (
          <ruby key={index}>
            {chunk.t}
            <rt className={cn("text-[0.55em]", chunk.mark === "heteronym" && "text-amber-600 dark:text-amber-400")}>{chunk.k}</rt>
          </ruby>
        ) : (
          <Fragment key={index}>{chunk.t}</Fragment>
        ),
      )}
    </p>
  )
}
