/** Who said it, by colour: the other party stays neutral, the user is sky blue (readable in light and dark). */
export const SPEAKER_STYLE = {
  other: { bubble: "border-border bg-muted/60", label: "text-muted-foreground" },
  me: { bubble: "border-sky-500/30 bg-sky-500/10", label: "text-sky-700 dark:text-sky-300" },
} as const
