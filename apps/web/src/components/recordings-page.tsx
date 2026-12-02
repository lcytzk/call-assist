import { Button } from "@workspace/ui/components/button"
import { ArrowLeft } from "lucide-react"
import { SessionsList } from "@/components/sessions-list"
import type { useSessions } from "@/hooks/use-sessions"

export function RecordingsPage({ sessions, onBack }: { sessions: ReturnType<typeof useSessions>; onBack: () => void }) {
  return (
    <div className="mx-auto flex min-h-svh w-full max-w-4xl flex-col gap-2 px-3 py-2">
      <header className="flex items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="返回" onClick={onBack}>
          <ArrowLeft aria-hidden />
        </Button>
        <h1 className="text-base font-semibold tracking-tight">录音</h1>
      </header>
      <section className="rounded-xl border bg-card p-3">
        <SessionsList sessions={sessions.sessions} error={sessions.error} onDelete={sessions.remove} />
      </section>
    </div>
  )
}
