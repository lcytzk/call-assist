import { Button } from "@workspace/ui/components/button"
import { MicCallButton, type MicCallProps } from "@/components/call-header"
import { EngineTag, SourceTag } from "@/components/source-tag"
import { cn } from "@workspace/ui/lib/utils"
import { Check, ChevronDown, Loader2, Pencil, RefreshCw, Volume2, X } from "lucide-react"
import { useState } from "react"
import { RubyLine } from "@/components/reading-line"
import { useDocked } from "@/hooks/use-docked"
import type { SpeakFlow, SpeakFlowSnapshot, SpeakLine, SpeakLineState } from "@/lib/speak-flow"

const STATE_TEXT: Record<SpeakLineState, string> = {
  draft: "等你翻译",
  translating: "翻译中…",
  translated: "已翻译",
  synthesizing: "生成语音中…",
  ready: "语音已就绪",
  playing: "正在念…",
  played: "已念",
  "not-in-call": "没有在通话",
  error: "出错",
}

const TONE: Partial<Record<SpeakLineState, string>> = {
  played: "text-emerald-600 dark:text-emerald-400",
  "not-in-call": "text-amber-700 dark:text-amber-400",
  error: "text-destructive",
}

const PLAYED_TEXT = { phone: "已念给对方", mac: "已在 Mac 上放", "mac-virtual-mic": "已送进虚拟麦克风" } as const

const BUSY: SpeakLineState[] = ["translating", "synthesizing", "playing"]

function StateLabel({ line }: { line: SpeakLine }) {
  const sent = line.state === "played" ? (line.macOnly ? "未在通话，只在 Mac 上放了" : PLAYED_TEXT[line.output ?? "phone"]) : STATE_TEXT[line.state]
  return (
    <span role="status" className={cn("flex min-w-0 items-center gap-1 text-xs", TONE[line.state] ?? "text-muted-foreground")}>
      {BUSY.includes(line.state) && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {line.state === "played" && <Check className="size-3.5" aria-hidden />}
      <span className="truncate">{sent}</span>
    </span>
  )
}

function Editor({ line, flow, onClose }: { line: SpeakLine; flow: SpeakFlow; onClose: () => void }) {
  const [text, setText] = useState(line.ja ?? "")
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        void flow.edit(line.id, text)
        onClose()
      }}
    >
      <input
        autoFocus
        lang="ja"
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-label="修改日语"
        className="h-8 min-w-0 flex-1 rounded-lg border bg-background px-2.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Button type="submit" size="sm" disabled={!text.trim()}>
        确定
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>
        取消
      </Button>
    </form>
  )
}

/** What the user said in Chinese, kept beside the translation because the recognition can be wrong; the pencil corrects it and translates the same line again. */
function OriginalRow({ line, flow, busy }: { line: SpeakLine; flow: SpeakFlow; busy: boolean }) {
  const [text, setText] = useState<string>()
  const close = () => setText(undefined)
  if (text === undefined) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <p className="min-w-0 truncate text-xs text-muted-foreground" title={line.zh}>
          <SourceTag kind="original" />
          {line.zh}
        </p>
        <Button variant="ghost" size="icon-xs" aria-label="编辑原话" title={busy ? "处理中，稍后再改" : "编辑原话：识别错了就改，改完重新翻译"} disabled={busy} onClick={() => setText(line.zh)}>
          <Pencil aria-hidden />
        </Button>
      </div>
    )
  }
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        void flow.editOriginal(line.id, text)
        close()
      }}
    >
      <input
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && close()}
        aria-label="编辑原话"
        className="h-7 min-w-0 flex-1 rounded-lg border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Button type="submit" size="xs" disabled={!text.trim()}>
        重新翻译
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={close}>
        取消
      </Button>
    </form>
  )
}

interface CardProps {
  line: SpeakLine
  flow: SpeakFlow
  synthesize: boolean
  backTranslate: boolean
}

function LineCard({ line, flow, synthesize, backTranslate }: CardProps) {
  const [editing, setEditing] = useState(false)
  const busy = BUSY.includes(line.state)
  const canPlay = synthesize && Boolean(line.ja) && !busy
  const needsAudio = !line.audioId && line.state !== "played"
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <OriginalRow key={line.zh} line={line} flow={flow} busy={busy} />
        <EngineTag engine={line.engine} />
        <StateLabel line={line} />
        <Button variant="ghost" size="icon-xs" aria-label="删除这句" title="从卡片上去掉" onClick={() => flow.dismiss(line.id)}>
          <X aria-hidden />
        </Button>
      </div>

      {line.ja ? (
        editing ? (
          <Editor line={line} flow={flow} onClose={() => setEditing(false)} />
        ) : (
          <>
            <RubyLine reading={line.reading} className="text-xl font-semibold lg:text-3xl" />
            {backTranslate && line.back && <p className="text-sm">
                <SourceTag kind="back" engine={line.engine} />
                {line.back}
              </p>}
            {line.edited && <p className="text-xs text-muted-foreground">日语已手动修改，没有回译</p>}
            {line.note && <p className="text-sm text-amber-700 dark:text-amber-400">{line.note}</p>}
          </>
        )
      ) : line.state === "draft" ? (
        <p className="text-sm text-muted-foreground">还没有翻译：点「翻译」把它变成日语。</p>
      ) : null}

      {line.message && line.state !== "played" && (
        <p role={line.state === "error" ? "alert" : undefined} className={cn("text-xs break-words", TONE[line.state])}>
          {line.state === "error" && line.failedStep ? `${{ translate: "翻译", synthesize: "生成语音", play: "播放" }[line.failedStep]}失败：` : ""}
          {line.message}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {line.state === "draft" && (
          <Button size="sm" onClick={() => void flow.translate(line.id)}>
            翻译
          </Button>
        )}
        {line.state === "error" && line.failedStep === "translate" && (
          <Button size="sm" onClick={() => void flow.translate(line.id)}>
            重试
          </Button>
        )}
        {line.ja && synthesize && needsAudio && line.state !== "error" && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void flow.synthesize(line.id)}>
            生成语音
          </Button>
        )}
        {line.ja && synthesize && (
          <Button size="sm" disabled={!canPlay} onClick={() => void flow.play(line.id)}>
            <Volume2 data-icon="inline-start" aria-hidden />
            {line.state === "played" ? "再念一次" : "念"}
          </Button>
        )}
        {line.ja && !synthesize && <span className="text-xs text-muted-foreground">生成语音已关闭，只出日语文字</span>}
        {line.ja && (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void flow.translate(line.id)}>
              <RefreshCw data-icon="inline-start" aria-hidden />
              重新翻译
            </Button>
            <Button size="sm" variant="ghost" disabled={busy || editing} onClick={() => setEditing(true)}>
              <Pencil data-icon="inline-start" aria-hidden />
              编辑
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

interface Props {
  snapshot: SpeakFlowSnapshot
  flow: SpeakFlow
  synthesize: boolean
  backTranslate: boolean
  /** The microphone is listening for Chinese, so the hint can mention speaking. */
  byMic: boolean
  /** The model that translates, shown so a wrong choice is visible. */
  modelLabel: string
  micCall?: MicCallProps
  className?: string
}

/** The user's own outgoing line: the newest one in full, the few before it as one-line rows to say again. */
export function SpeakCard({ snapshot, flow, synthesize, backTranslate, byMic, modelLabel, micCall, className }: Props) {
  const docked = useDocked()
  const [showEarlier, setShowEarlier] = useState(false)
  const { lines } = snapshot
  const newest = lines.at(-1)
  const earlier = lines.slice(0, -1).reverse()

  return (
    <section aria-label="代我说" className={cn("flex min-w-0 shrink-0 flex-col gap-1.5", !docked && "rounded-xl border bg-card p-2 shadow-sm lg:p-3", docked && "rounded-lg border bg-sky-500/5 p-2", className)}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <h3 className="text-sm font-medium text-foreground">代我说</h3>
        <span className="truncate">翻译模型：{modelLabel}</span>
        <span className="flex-1" />
        {micCall && <MicCallButton {...micCall} />}
        {earlier.length > 0 && (
          <Button variant="ghost" size="xs" aria-expanded={showEarlier} onClick={() => setShowEarlier((open) => !open)}>
            前 {earlier.length} 句
            <ChevronDown data-icon="inline-end" className={cn("transition-transform", showEarlier && "rotate-180")} aria-hidden />
          </Button>
        )}
      </div>

      {newest ? (
        <LineCard key={newest.id} line={newest} flow={flow} synthesize={synthesize} backTranslate={backTranslate} />
      ) : (
        <p className="text-sm text-muted-foreground">{byMic ? "对着麦克风说中文，或在下面输入，译成日语后在这里念出来。" : "在下面输入中文，译成日语后在这里念出来。"}</p>
      )}

      {showEarlier && (
        <ul className="flex flex-col divide-y border-t">
          {earlier.map((line) => (
            <li key={line.id} className="flex items-center gap-2 py-1">
              <span className="min-w-0 flex-1 truncate text-sm" lang="ja" title={line.zh}>
                {line.ja ?? line.zh}
              </span>
              <StateLabel line={line} />
              {line.ja && synthesize && (
                <Button size="xs" variant="outline" disabled={BUSY.includes(line.state)} onClick={() => void flow.play(line.id)}>
                  念
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
