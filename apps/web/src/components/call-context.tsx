import { inventedNumbers } from "@api/reply/tidy-numbers"
import { MAX_KEYTERM_LENGTH, MAX_KEYTERMS, usableKeyterms } from "@api/stt/keyterm-limits"
import { Button } from "@workspace/ui/components/button"
import { Loader2, WandSparkles } from "lucide-react"
import { useSyncExternalStore } from "react"
import { KeytermsHelp } from "@/components/keyterms-help"
import { TopicField } from "@/components/topic-field"
import { FIELD_CLASS } from "@/lib/field-class"
import { parseKeyterms } from "@/lib/preferences"
import type { RecognizerId } from "@/lib/recognizers"
import type { TopicTidy } from "@/lib/topic-tidy"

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
  /** During a call the topic is a one-line preview until editing is switched on. */
  editing: boolean
  onEditingChange: (editing: boolean) => void
}

export function CallContext({ topic, onTopicChange, topicPlaceholder, keytermsText, onKeytermsChange, recording, recognizer, tidy, editing, onEditingChange }: Props) {
  const { phase, undoable } = useSyncExternalStore(tidy.subscribe, tidy.getSnapshot)
  const unknownNumbers = phase.name === "review" ? inventedNumbers(phase.original, phase.draft) : []
  const dropped = recognizer === "elevenlabs" ? usableKeyterms(parseKeyterms(keytermsText)).dropped : []

  if (recording && !editing && phase.name === "idle") {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-background/50 py-1 pr-1 pl-2.5 text-sm">
        <span className="shrink-0 text-xs text-muted-foreground">通话主题</span>
        <span className="min-w-0 flex-1 truncate" title={topic}>
          {topic.trim() || <span className="text-muted-foreground">（没写）</span>}
        </span>
        <Button variant="ghost" size="sm" onClick={() => onEditingChange(true)}>
          编辑
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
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
        <div className="flex flex-col gap-1.5 rounded-lg border border-primary/40 bg-primary/5 p-2" role="group" aria-label="整理结果">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">原文</span>
            <p className="max-h-24 overflow-y-auto text-sm whitespace-pre-wrap text-muted-foreground">{phase.original}</p>
          </div>
          {unknownNumbers.length > 0 && (
            <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
              整理结果里有原文没有的数字：{unknownNumbers.join("、")}，请核对
            </p>
          )}
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">整理后（可以直接改）</span>
            <textarea
              value={phase.draft}
              onChange={(event) => tidy.editDraft(event.target.value)}
              className={`${FIELD_CLASS} max-h-64 min-h-24 resize-y [field-sizing:content]`}
            />
          </label>
          <div className="flex gap-2">
            <Button
              disabled={!phase.draft.trim()}
              onClick={() => {
                const text = tidy.accept(topic)
                if (text !== undefined) onTopicChange(text)
              }}
            >
              用这个
            </Button>
            <Button variant="outline" onClick={() => tidy.discard()}>
              取消
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1 text-sm">
        <div className="flex items-center gap-1">
          <label htmlFor="keyterms" className="text-muted-foreground">
            关键词（可选）
          </label>
          <KeytermsHelp recognizer={recognizer} />
        </div>
        <input
          id="keyterms"
          value={keytermsText}
          onChange={(event) => onKeytermsChange(event.target.value)}
          placeholder="店名、商品名，用逗号分隔"
          className={FIELD_CLASS}
        />
        {dropped.length > 0 && <p className="text-xs break-words text-muted-foreground">ElevenLabs 没有使用（超过 {MAX_KEYTERM_LENGTH} 字或多于 {MAX_KEYTERMS} 个）：{dropped.join("、")}</p>}
      </div>
      {recording && (
        <div>
          <Button variant="outline" size="sm" onClick={() => onEditingChange(false)}>
            收起
          </Button>
        </div>
      )}
    </div>
  )
}
