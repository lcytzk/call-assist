import type { PrepPhrase, PrepWord, TidyPrep } from "@api/reply/types"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { ChevronDown, ChevronUp } from "lucide-react"
import { type ReactNode, useState } from "react"
import { RubyLine } from "@/components/reading-line"
import { useDocked } from "@/hooks/use-docked"

const CARD_CLASS = "flex min-h-0 flex-col rounded-lg border bg-background/50"
const TOGGLE_CLASS = "flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left text-sm focus-visible:outline-2"

export function Japanese({ item }: { item: PrepWord }) {
  if (item.reading.chunks.length) return <RubyLine reading={item.reading} className="text-base" />
  return (
    <p className="text-base leading-[2.1] break-words" lang="ja">
      {item.ja}
    </p>
  )
}

interface CardProps {
  label: string
  summary: string
  open: boolean
  onToggle: () => void
  action?: ReactNode
  className?: string
  children: ReactNode
}

/** Shown in a dock panel that has nothing to show yet, so the panel keeps its place in the layout. */
export function EmptyPanel({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>
}

export function Card({ label, summary, open, onToggle, action, className, children }: CardProps) {
  const docked = useDocked()
  const Chevron = open ? ChevronUp : ChevronDown
  if (docked) {
    return (
      <div className="flex min-h-0 flex-col gap-1.5">
        {action && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{summary}</span>
            {action}
          </div>
        )}
        {children}
      </div>
    )
  }
  return (
    <section className={cn(CARD_CLASS, className)} aria-label={label}>
      <div className="flex shrink-0 items-center gap-1 pr-1">
        <button type="button" aria-expanded={open} onClick={onToggle} className={TOGGLE_CLASS}>
          <span className="font-medium">{label}</span>
          <span className="truncate text-xs text-muted-foreground">{summary}</span>
          <Chevron className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
        {action}
      </div>
      {open && <div className="min-h-0 overflow-y-auto border-t px-2.5 py-2">{children}</div>}
    </section>
  )
}

export function ClearButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      清除
    </Button>
  )
}

/** What might be read out during a call, so it stays open and sits where the reply is. */
export function PhrasesCard({ phrases, onClear, className }: { phrases: PrepPhrase[]; onClear: () => void; className?: string }) {
  const [open, setOpen] = useState(true)
  const docked = useDocked()
  if (!phrases.length) return docked ? <EmptyPanel>整理通话主题时会生成常用句。</EmptyPanel> : null
  return (
    <Card label="常用句" summary={`${phrases.length} 句`} open={open} onToggle={() => setOpen(!open)} action={<ClearButton onClick={onClear} />} className={className}>
      <ul className="flex flex-col gap-1.5">
        {phrases.map((phrase) => (
          <li key={phrase.ja} className="min-w-0">
            <Japanese item={phrase} />
            <p className="-mt-1 text-sm break-words">
              {phrase.zh}
              {phrase.when && <span className="ml-1.5 text-xs text-muted-foreground">{phrase.when}</span>}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  )
}

interface WordsProps {
  prep: TidyPrep | undefined
  recording: boolean
  onClear: () => void
}

/** Words are for study before the call, so a call starts with the list folded. */
export function WordsCard({ prep, recording, onClear }: WordsProps) {
  const [choice, setChoice] = useState<{ recording: boolean; open: boolean }>()
  const docked = useDocked()
  if (!prep?.words.length) return docked ? <EmptyPanel>整理通话主题时会生成预习单词。</EmptyPanel> : null
  const open = choice?.recording === recording ? choice.open : !recording

  return (
    <Card label="预习单词" summary={`${prep.words.length} 词`} open={open} onToggle={() => setChoice({ recording, open: !open })} action={<ClearButton onClick={onClear} />}>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
        {prep.words.map((word) => (
          <li key={word.ja} className="min-w-0">
            <Japanese item={word} />
            <p className="-mt-1 text-xs break-words text-muted-foreground">{word.zh}</p>
          </li>
        ))}
      </ul>
    </Card>
  )
}
