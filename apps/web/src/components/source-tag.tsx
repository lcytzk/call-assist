import { cn } from "@workspace/ui/lib/utils"
import { engineName, type SpeakModel } from "@/lib/speak-model"

const BACK_HINT = "把译出的日语再翻回中文，用来核对意思有没有偏"

export function backHint(engine: SpeakModel | undefined): string {
  return engine === "plamo" ? `${BACK_HINT}；由 PLaMo 另跑一次日译中` : `${BACK_HINT}；和日语是同一次调用生成的`
}

const TAG = "text-xs font-normal text-muted-foreground/70"

/** A small muted prefix saying where a line of Chinese comes from; the back-translation also says which model made it. */
export function SourceTag({ kind, engine, className }: { kind: "original" | "back"; engine?: SpeakModel; className?: string }) {
  if (kind === "original") return <span className={cn(TAG, "mr-1", className)}>原话</span>
  return (
    <span className={cn(TAG, "mr-1 cursor-help", className)} title={backHint(engine)}>
      回译{engine && ` · ${engineName(engine)}`}
    </span>
  )
}

/** Which model made the Japanese on a line. */
export function EngineTag({ engine }: { engine: SpeakModel | undefined }) {
  return engine ? <span className="shrink-0 text-xs text-muted-foreground/70">{engineName(engine)}</span> : null
}
