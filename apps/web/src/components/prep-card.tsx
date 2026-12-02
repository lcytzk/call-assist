import type { PrepWord, TidyPrep } from "@api/reply/types"
import { Button } from "@workspace/ui/components/button"
import { ChevronDown, ChevronUp } from "lucide-react"
import { useState } from "react"
import { RubyLine } from "@/components/reading-line"

interface Props {
  prep: TidyPrep | undefined
  recording: boolean
  onClear: () => void
}

function Japanese({ item }: { item: PrepWord }) {
  if (item.reading.chunks.length) return <RubyLine reading={item.reading} className="text-base" />
  return (
    <p className="text-base leading-[2.1] break-words" lang="ja">
      {item.ja}
    </p>
  )
}

/** Phrases are what might be read out during a call, so only the word list gives way then. */
export function PrepCard({ prep, recording, onClear }: Props) {
  const [cardChoice, setCardChoice] = useState<{ recording: boolean; open: boolean }>()
  const [wordsChoice, setWordsChoice] = useState<{ recording: boolean; open: boolean }>()
  if (!prep) return null
  const open = cardChoice?.recording === recording ? cardChoice.open : true
  const wordsOpen = wordsChoice?.recording === recording ? wordsChoice.open : !recording
  const Chevron = open ? ChevronUp : ChevronDown
  const WordsChevron = wordsOpen ? ChevronUp : ChevronDown

  return (
    <section className="rounded-lg border bg-background/50" aria-label="预习">
      <div className="flex items-center gap-1 pr-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setCardChoice({ recording, open: !open })}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left text-sm focus-visible:outline-2"
        >
          <span className="font-medium">预习</span>
          <span className="truncate text-xs text-muted-foreground">
            {prep.words.length} 词 · {prep.phrases.length} 句
          </span>
          <Chevron className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
        <Button variant="ghost" size="sm" onClick={onClear}>
          清除
        </Button>
      </div>
      {open && (
        <div className="flex flex-col gap-2 border-t px-2.5 py-2">
          {prep.phrases.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-xs text-muted-foreground">常用句</h3>
              <ul className="flex flex-col gap-1">
                {prep.phrases.map((phrase) => (
                  <li key={phrase.ja} className="min-w-0">
                    <Japanese item={phrase} />
                    <p className="-mt-1 text-sm break-words">
                      {phrase.zh}
                      {phrase.when && <span className="ml-1.5 text-xs text-muted-foreground">{phrase.when}</span>}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {prep.words.length > 0 && (
            <div className="flex flex-col gap-1">
              {recording ? (
                <button
                  type="button"
                  aria-expanded={wordsOpen}
                  onClick={() => setWordsChoice({ recording, open: !wordsOpen })}
                  className="flex w-fit items-center gap-1 rounded-md text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  单词 {prep.words.length}
                  <WordsChevron className="size-3.5" aria-hidden />
                </button>
              ) : (
                <h3 className="text-xs text-muted-foreground">单词</h3>
              )}
              {(wordsOpen || !recording) && (
                <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
                  {prep.words.map((word) => (
                    <li key={word.ja} className="min-w-0">
                      <Japanese item={word} />
                      <p className="-mt-1 text-xs break-words text-muted-foreground">{word.zh}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
