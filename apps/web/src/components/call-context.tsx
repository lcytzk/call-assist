import { Button } from "@workspace/ui/components/button"
import { ChevronDown, ChevronRight, Loader2, Pencil, WandSparkles } from "lucide-react"
import { type ReactNode, useState, useSyncExternalStore } from "react"
import { ConfirmButton } from "@/components/confirm-button"
import { KeytermsRow } from "@/components/keyterms-row"
import { TopicField } from "@/components/topic-field"
import { TopicOutlineView } from "@/components/topic-outline"
import { useDocked } from "@/hooks/use-docked"
import { useQuestionChecks } from "@/hooks/use-question-checks"
import { clearChecked } from "@/lib/question-checks"
import type { RecognizerId } from "@/lib/recognizers"
import type { TopicTidy } from "@/lib/topic-tidy"
import { parseTopicOutline, questionItems, topicMode } from "@/lib/topic-outline"

const RECORDING_TOPIC_ROWS = 3

interface Props {
  topic: string
  onTopicChange: (value: string) => void
  topicPlaceholder: string
  keytermsText: string
  onKeytermsChange: (value: string) => void
  recording: boolean
  recognizer?: RecognizerId
  tidy: TopicTidy
  /** The user asked to edit the topic; a settled topic is read, and an empty one is always edited. */
  editing: boolean
  onEditingChange: (editing: boolean) => void
}

function OriginalFold({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <div className="flex flex-col gap-0.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-fit items-center gap-0.5 rounded-md text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <Chevron className="size-3.5" aria-hidden />
        原文
      </button>
      {open && <p className="max-h-32 overflow-y-auto pl-4 text-sm break-words whitespace-pre-wrap text-muted-foreground">{text}</p>}
    </div>
  )
}

function ReadView({ topic, recording, original, undoable, onEdit, onUndo, clear }: { topic: string; recording: boolean; original?: string; undoable: boolean; onEdit: () => void; onUndo: () => void; clear: ReactNode }) {
  const outline = parseTopicOutline(topic)
  const checks = useQuestionChecks(questionItems(outline), recording)
  const docked = useDocked()
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-7 items-center gap-1">
        {!docked && <span className="text-sm font-medium">通话主题</span>}
        <span className="flex-1" />
        {checks.checked.size > 0 && (
          <Button variant="ghost" size="sm" onClick={checks.reset}>
            重置
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onEdit}>
          <Pencil data-icon="inline-start" aria-hidden />
          编辑
        </Button>
        {clear}
      </div>
      <TopicOutlineView outline={outline} checks={checks} />
      {undoable && (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{original?.trim() ? <OriginalFold text={original} /> : null}</div>
          <button type="button" className="shrink-0 rounded-md text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={onUndo}>
            撤销整理
          </button>
        </div>
      )}
    </div>
  )
}

function InventedNumbers({ numbers, onDismiss }: { numbers: string[]; onDismiss: () => void }) {
  return (
    <p role="status" className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
      <span className="min-w-0 flex-1">整理结果里有原文没有的数字：{numbers.join("、")}，请核对（展开「原文」对照）</span>
      <button type="button" className="shrink-0 underline-offset-4 hover:underline" onClick={onDismiss}>
        知道了
      </button>
    </p>
  )
}

export function CallContext({ topic, onTopicChange, topicPlaceholder, keytermsText, onKeytermsChange, recording, recognizer, tidy, editing, onEditingChange }: Props) {
  const { phase, undoable, original, invented, prep, opening } = useSyncExternalStore(tidy.subscribe, tidy.getSnapshot)
  const working = phase.name === "working"
  const hasContent = Boolean(topic.trim() || prep || opening || undoable)
  const reading = topicMode(editing, topic) === "read" && phase.name === "idle"

  const runTidy = async () => {
    const tidied = await tidy.run(topic)
    if (tidied === undefined) return
    onTopicChange(tidied)
    onEditingChange(false)
  }

  const clearAll = () => {
    tidy.clearAll()
    try {
      clearChecked(localStorage)
    } catch {
      // blocked storage has no ticks to clear
    }
    onTopicChange("")
    onEditingChange(true)
  }
  const clear = hasContent ? (
    <ConfirmButton label="清空" confirmLabel="确认清空" title={working ? "整理中，先取消整理" : "清空主题、原文、开场白、常用句和预习单词（关键词保留）"} disabled={working} onConfirm={clearAll} />
  ) : undefined

  return (
    <div className="flex flex-col gap-2">
      {invented.length > 0 && <InventedNumbers numbers={invented} onDismiss={() => tidy.dismissInvented()} />}
      {reading ? (
        <ReadView
          topic={topic}
          recording={recording}
          original={original}
          undoable={undoable}
          onEdit={() => onEditingChange(true)}
          onUndo={() => onTopicChange(tidy.undo() ?? topic)}
          clear={clear}
        />
      ) : (
        <>
          <TopicField
            value={topic}
            onChange={(value) => {
              tidy.topicEdited()
              onTopicChange(value)
            }}
            placeholder={topicPlaceholder}
            recording={recording}
            minRows={recording ? RECORDING_TOPIC_ROWS : undefined}
            actions={
              <>
                {undoable && (
                  <Button variant="ghost" size="sm" onClick={() => onTopicChange(tidy.undo() ?? topic)}>
                    撤销整理
                  </Button>
                )}
                {phase.name === "working" ? (
                  <>
                    <Button variant="outline" size="sm" disabled>
                      <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden />
                      整理中…
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => tidy.cancel()}>
                      取消
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" disabled={!topic.trim()} onClick={() => void runTidy()}>
                    <WandSparkles data-icon="inline-start" aria-hidden />
                    整理
                  </Button>
                )}
                {clear}
                {topic.trim() && phase.name !== "working" && (
                  <Button size="sm" onClick={() => onEditingChange(false)}>
                    完成
                  </Button>
                )}
              </>
            }
          />
          {phase.name === "failed" && (
            <p role="alert" className="flex items-start gap-2 text-xs break-words text-destructive">
              <span className="min-w-0 flex-1">整理失败：{phase.message}</span>
              <button type="button" className="shrink-0 underline-offset-4 hover:underline" onClick={() => tidy.discard()}>
                知道了
              </button>
            </p>
          )}
        </>
      )}
      <KeytermsRow text={keytermsText} onChange={onKeytermsChange} recognizer={recognizer} />
    </div>
  )
}
