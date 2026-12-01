import { readFileSync, statSync } from "node:fs"

export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    else value = value.replace(/\s+#.*$/, "")
    if (value) values[match[1]] = value
  }
  return values
}

export interface SecretReader {
  get(name: string): string | undefined
}

/** Keys live in a git-ignored file next to the app; it is re-read when it changes, so a new key needs no restart. */
export class EnvFileSecrets implements SecretReader {
  private values: Record<string, string> = {}
  private loadedMtime = -1

  constructor(
    private readonly path: string,
    private readonly fallback: Record<string, string | undefined> = process.env,
  ) {}

  get(name: string): string | undefined {
    this.reload()
    return this.values[name] ?? (this.fallback[name] || undefined)
  }

  private reload(): void {
    try {
      const mtime = statSync(this.path).mtimeMs
      if (mtime === this.loadedMtime) return
      this.values = parseEnvFile(readFileSync(this.path, "utf8"))
      this.loadedMtime = mtime
    } catch {
      this.values = {}
      this.loadedMtime = -1
    }
  }
}
