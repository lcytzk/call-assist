import { cn } from "@workspace/ui/lib/utils"
import { Check } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import type { QuestionChecks } from "@/hooks/use-question-checks"
import { QUESTIONS_TITLE, type TopicOutline } from "@/lib/topic-outline"

interface Props {
  outline: TopicOutline
  /** Without it the questions are plain bullets. */
  checks?: QuestionChecks
}

function FreeText({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)

  useLayoutEffect(() => {
    const paragraph = ref.current
    if (paragraph && !open) setOverflows(paragraph.scrollHeight > paragraph.clientHeight + 1)
  }, [text, open])

  return (
    <div className="flex flex-col items-start gap-0.5">
      <p ref={ref} className={cn("text-sm break-words whitespace-pre-wrap", !open && "line-clamp-4")}>
        {text}
      </p>
      {(overflows || open) && (
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)}>
          {open ? "收起" : "展开"}
        </button>
      )}
    </div>
  )
}

function Bullet({ text }: { text: string }) {
  return (
    <li className="flex items-start gap-2">
      <span aria-hidden className="mt-[0.55rem] size-1 shrink-0 rounded-full bg-muted-foreground/60" />
      <span className="min-w-0 break-words">{text}</span>
    </li>
  )
}

function Question({ text, done, onToggle }: { text: string; done: boolean; onToggle: () => void }) {
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        onClick={onToggle}
        className="flex w-full items-start gap-1.5 rounded-md text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={cn("mt-[0.2rem] grid size-4 shrink-0 place-items-center rounded border", done ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50")}>
          {done && <Check className="size-3" aria-hidden />}
        </span>
        <span className={cn("min-w-0 break-words", done && "text-muted-foreground line-through")}>{text}</span>
      </button>
    </li>
  )
}

/** The tidied topic as the call needs it: what is left to ask first, then what to answer. */
export function TopicOutlineView({ outline, checks }: Props) {
  if (outline.kind === "text") return <FreeText text={outline.text} />
  return (
    <div className="flex flex-col gap-2">
      {outline.sections.map((section) => (
        <section key={section.title} aria-label={section.title || undefined}>
          {section.title && <h3 className="mb-0.5 text-[0.7rem] font-medium tracking-wide text-muted-foreground">{section.title}</h3>}
          <ul className="flex flex-col gap-0.5 text-sm">
            {section.items.map((item, index) =>
              checks && section.title === QUESTIONS_TITLE ? (
                <Question key={`${index}:${item}`} text={item} done={checks.checked.has(item)} onToggle={() => checks.toggle(item)} />
              ) : (
                <Bullet key={`${index}:${item}`} text={item} />
              ),
            )}
          </ul>
        </section>
      ))}
    </div>
  )
}
