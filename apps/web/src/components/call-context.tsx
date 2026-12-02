import { inventedNumbers } from "@api/reply/tidy-numbers"
import { Button } from "@workspace/ui/components/button"
import { ChevronDown, ChevronRight, Loader2, Pencil, WandSparkles } from "lucide-react"
import { useState, useSyncExternalStore } from "react"
import { KeytermsRow } from "@/components/keyterms-row"
import { TopicField } from "@/components/topic-field"
import { TopicOutlineView } from "@/components/topic-outline"
import { useQuestionChecks } from "@/hooks/use-question-checks"
import { FIELD_CLASS } from "@/lib/field-class"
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

function ReadView({ topic, recording, original, undoable, onEdit, onUndo }: { topic: string; recording: boolean; original?: string; undoable: boolean; onEdit: () => void; onUndo: () => void }) {
  const outline = parseTopicOutline(topic)
  const checks = useQuestionChecks(questionItems(outline), recording)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-7 items-center gap-1">
        <span className="text-sm font-medium">通话主题</span>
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

function ReviewPanel({ tidy, original, draft, topic, onAccept }: { tidy: TopicTidy; original: string; draft: string; topic: string; onAccept: (text: string) => void }) {
  const [adjusting, setAdjusting] = useState(false)
  const unknownNumbers = inventedNumbers(original, draft)
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-primary/40 bg-primary/5 p-2" role="group" aria-label="整理结果">
      <OriginalFold text={original} />
      {unknownNumbers.length > 0 && (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
          整理结果里有原文没有的数字：{unknownNumbers.join("、")}，请核对
        </p>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex min-h-6 items-center">
          <span className="text-xs text-muted-foreground">整理后</span>
          <span className="flex-1" />
          <Button variant="ghost" size="xs" onClick={() => setAdjusting(!adjusting)}>
            {adjusting ? "看效果" : "修改"}
          </Button>
        </div>
        {adjusting ? (
          <textarea
            aria-label="整理后的主题"
            value={draft}
            onChange={(event) => tidy.editDraft(event.target.value)}
            className={`${FIELD_CLASS} max-h-64 min-h-24 resize-y [field-sizing:content]`}
          />
        ) : (
          <TopicOutlineView outline={parseTopicOutline(draft)} />
        )}
      </div>
      <div className="flex gap-2">
        <Button
          disabled={!draft.trim()}
          onClick={() => {
            const text = tidy.accept(topic)
            if (text !== undefined) onAccept(text)
          }}
        >
          用这个
        </Button>
        <Button variant="outline" onClick={() => tidy.discard()}>
          取消
        </Button>
      </div>
    </div>
  )
}

export function CallContext({ topic, onTopicChange, topicPlaceholder, keytermsText, onKeytermsChange, recording, recognizer, tidy, editing, onEditingChange }: Props) {
  const { phase, undoable, original } = useSyncExternalStore(tidy.subscribe, tidy.getSnapshot)
  const reading = topicMode(editing, topic) === "read" && phase.name === "idle"

  return (
    <div className="flex flex-col gap-2">
      {reading ? (
        <ReadView
          topic={topic}
          recording={recording}
          original={original}
          undoable={undoable}
          onEdit={() => onEditingChange(true)}
          onUndo={() => onTopicChange(tidy.undo() ?? topic)}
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
                  <Button variant="outline" size="sm" disabled={!topic.trim() || phase.name === "review"} onClick={() => void tidy.run(topic)}>
                    <WandSparkles data-icon="inline-start" aria-hidden />
                    整理
                  </Button>
                )}
                {topic.trim() && phase.name !== "review" && phase.name !== "working" && (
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
          {phase.name === "review" && (
            <ReviewPanel
              tidy={tidy}
              original={phase.original}
              draft={phase.draft}
              topic={topic}
              onAccept={(text) => {
                onTopicChange(text)
                onEditingChange(false)
              }}
            />
          )}
        </>
      )}
      <KeytermsRow text={keytermsText} onChange={onKeytermsChange} recognizer={recognizer} />
    </div>
  )
}
