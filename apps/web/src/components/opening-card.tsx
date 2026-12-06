import type { TidyOpening } from "@api/reply/types"
import { cn } from "@workspace/ui/lib/utils"
import { useEffect, useState } from "react"
import { Card, ClearButton, EmptyPanel } from "@/components/prep-card"
import { RubyLine } from "@/components/reading-line"
import { useDocked } from "@/hooks/use-docked"

interface Props {
  opening: TidyOpening | undefined
  collapsed: boolean
  onClear: () => void
  onCollapsedChange: (collapsed: boolean) => void
  /** A new call, or a restarted conversation, starts with every sentence unread again. */
  recording: boolean
  /** Changes when the conversation starts over without a new recording. */
  conversationEpoch: number
  className?: string
}

/** What to say first when the other side must be told the situation; stays on screen and is read a sentence at a time. */
export function OpeningCard({ opening, collapsed, onClear, onCollapsedChange, recording, conversationEpoch, className }: Props) {
  const [read, setRead] = useState<ReadonlySet<number>>(new Set())
  const docked = useDocked()
  useEffect(() => setRead(new Set()), [opening, recording, conversationEpoch])
  if (!opening) return docked ? <EmptyPanel>需要先向对方交代情况的电话，整理通话主题时会给出开场白。</EmptyPanel> : null
  const toggle = (index: number) =>
    setRead((current) => {
      const next = new Set(current)
      if (!next.delete(index)) next.add(index)
      return next
    })
  return (
    <Card
      label="开场白"
      summary={collapsed ? opening.sentences[0].ja : `${opening.sentences.length} 句，点一句标为已读`}
      open={!collapsed}
      onToggle={() => onCollapsedChange(!collapsed)}
      action={<ClearButton onClick={onClear} />}
      className={cn("rounded-xl bg-card shadow-sm", className)}
    >
      <ol className="flex flex-col gap-1">
        {opening.sentences.map((sentence, index) => (
          <li key={index}>
            <button
              type="button"
              aria-pressed={read.has(index)}
              onClick={() => toggle(index)}
              className={cn("w-full rounded-md px-1.5 py-0.5 text-left focus-visible:outline-2", read.has(index) ? "opacity-40" : "hover:bg-muted/60")}
            >
              {sentence.reading.chunks.length ? (
                <RubyLine reading={sentence.reading} className="text-base sm:text-lg" />
              ) : (
                <p className="text-base leading-[2.1] break-words sm:text-lg" lang="ja">
                  {sentence.ja}
                </p>
              )}
              <p className="-mt-1 text-xs break-words text-muted-foreground">{sentence.zh}</p>
            </button>
          </li>
        ))}
      </ol>
      {opening.note && <p className="mt-1.5 px-1.5 text-xs text-muted-foreground">{opening.note}</p>}
    </Card>
  )
}
