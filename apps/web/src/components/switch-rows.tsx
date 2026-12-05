import { Switch } from "@workspace/ui/components/switch"
import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

export function SwitchGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col py-2 not-first:border-t">
      <h3 className="mb-1 px-0.5 text-[11px] font-medium tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

interface RowProps {
  label: string
  /** Shown as the tooltip; when the row is disabled it says why. */
  hint?: string
  disabled?: boolean
  note?: string
}

function RowShell({ label, hint, disabled, note, children, as: Tag }: RowProps & { children: ReactNode; as: "label" | "div" }) {
  return (
    <div title={hint}>
      <Tag className="flex min-h-8 items-center justify-between gap-3 text-sm">
        <span className={cn("min-w-0", disabled && "text-muted-foreground")}>{label}</span>
        {children}
      </Tag>
      {note && <p className="-mt-1 pb-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  )
}

export function SwitchRow({ checked, onChange, ...row }: RowProps & { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <RowShell {...row} as="label">
      <Switch size="sm" checked={checked} disabled={row.disabled} onCheckedChange={onChange} />
    </RowShell>
  )
}

export interface SegmentOption<T extends string> {
  value: T
  label: string
  title?: string
  disabled?: boolean
}

export function SegmentedRow<T extends string>({ value, options, onChange, ...row }: RowProps & { value: T; options: SegmentOption<T>[]; onChange: (value: T) => void }) {
  return (
    <RowShell {...row} as="div">
      <div role="radiogroup" aria-label={row.label} className={cn("flex h-7 shrink-0 rounded-md bg-muted p-0.5 text-xs", row.disabled && "opacity-50")}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            title={option.title}
            disabled={row.disabled || option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "rounded-sm px-2.5 whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
              option.value === value ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground enabled:hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </RowShell>
  )
}
