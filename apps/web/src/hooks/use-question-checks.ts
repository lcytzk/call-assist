import { useEffect, useMemo, useRef, useState } from "react"
import { loadChecked, saveChecked, ticksFor, toggleChecked } from "@/lib/question-checks"

export interface QuestionChecks {
  checked: ReadonlySet<string>
  toggle: (question: string) => void
  reset: () => void
}

function storage(): Storage | undefined {
  try {
    return localStorage
  } catch {
    return undefined
  }
}

/** Ticks on the questions to ask; the user's own memory aid, kept per question text and cleared when a new call starts. */
export function useQuestionChecks(questions: readonly string[], recording: boolean): QuestionChecks {
  const [stored, setStored] = useState(() => {
    const store = storage()
    return store ? loadChecked(store) : new Set<string>()
  })
  const key = questions.join("\n")
  const checked = useMemo(() => ticksFor(stored, key ? key.split("\n") : []), [stored, key])

  const update = (next: Set<string>) => {
    setStored(next)
    const store = storage()
    if (store) saveChecked(store, next)
  }

  const wasRecording = useRef(recording)
  useEffect(() => {
    if (recording && !wasRecording.current) update(new Set())
    wasRecording.current = recording
  }, [recording])

  return { checked, toggle: (question) => update(toggleChecked(checked, question)), reset: () => update(new Set()) }
}
