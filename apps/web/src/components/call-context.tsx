import { MAX_KEYTERM_LENGTH, MAX_KEYTERMS, usableKeyterms } from "@api/stt/keyterm-limits"
import { Button } from "@workspace/ui/components/button"
import { useState } from "react"
import { KeytermsHelp } from "@/components/keyterms-help"
import { TopicField } from "@/components/topic-field"
import { FIELD_CLASS } from "@/lib/field-class"
import { parseKeyterms } from "@/lib/preferences"
import type { RecognizerId } from "@/lib/recognizers"

const RECORDING_TOPIC_ROWS = 3

interface Props {
  topic: string
  onTopicChange: (value: string) => void
  topicPlaceholder: string
  keytermsText: string
  onKeytermsChange: (value: string) => void
  recording: boolean
  recognizer?: RecognizerId
}

/** Remount it (key) when a call starts or ends so it opens folded during a call and full otherwise. */
export function CallContext({ topic, onTopicChange, topicPlaceholder, keytermsText, onKeytermsChange, recording, recognizer }: Props) {
  const [editing, setEditing] = useState(false)
  const dropped = recognizer === "elevenlabs" ? usableKeyterms(parseKeyterms(keytermsText)).dropped : []

  if (recording && !editing) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-background/50 py-1 pr-1 pl-2.5 text-sm">
        <span className="shrink-0 text-xs text-muted-foreground">通话主题</span>
        <span className="min-w-0 flex-1 truncate" title={topic}>
          {topic.trim() || <span className="text-muted-foreground">（没写）</span>}
        </span>
        <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
          编辑
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <TopicField value={topic} onChange={onTopicChange} placeholder={topicPlaceholder} recording={recording} minRows={recording ? RECORDING_TOPIC_ROWS : undefined} />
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
          <Button variant="outline" size="xs" onClick={() => setEditing(false)}>
            收起
          </Button>
        </div>
      )}
    </div>
  )
}
