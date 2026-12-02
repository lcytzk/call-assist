import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"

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
  /** Stores a non-secret setting learned at run time (a detected region). */
  remember?(name: string, value: string): void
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

  remember(name: string, value: string): void {
    saveSetting(this.path, name, value)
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

export const WRITABLE_SECRET_NAMES = ["ELEVENLABS_API_KEY", "DASHSCOPE_API_KEY", "SONIOX_API_KEY", "DEEPSEEK_API_KEY"] as const

export const DASHSCOPE_REGION_NAME = "DASHSCOPE_REGION"
const SETTING_NAMES = [DASHSCOPE_REGION_NAME] as const

const MAX_SECRET_LENGTH = 500

export class SecretInputError extends Error {}

export function validateSecretInput(name: unknown, value: unknown): { name: string; value: string } {
  if (typeof name !== "string" || !(WRITABLE_SECRET_NAMES as readonly string[]).includes(name)) throw new SecretInputError("不支持的密钥名")
  const trimmed = typeof value === "string" ? value.trim() : ""
  if (!trimmed || trimmed.length > MAX_SECRET_LENGTH) throw new SecretInputError(`密钥长度需在 1 到 ${MAX_SECRET_LENGTH} 个字符之间`)
  if (/[\s#"'`\\]/.test(trimmed)) throw new SecretInputError("密钥里不能有空白、# 或引号")
  return { name, value: trimmed }
}

export function setEnvValue(text: string, name: string, value: string): string {
  const assignment = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`)
  const lines = text.split("\n")
  let replaced = false
  const kept: string[] = []
  for (const line of lines) {
    if (!assignment.test(line)) kept.push(line)
    else if (!replaced) {
      kept.push(`${name}=${value}`)
      replaced = true
    }
  }
  if (replaced) return kept.join("\n")
  const body = text === "" || text.endsWith("\n") ? text : `${text}\n`
  return `${body}${name}=${value}\n`
}

export function saveSecret(path: string, name: unknown, value: unknown): void {
  const input = validateSecretInput(name, value)
  writeEnvValue(path, input.name, input.value)
}

export function saveSetting(path: string, name: string, value: string): void {
  if (!(SETTING_NAMES as readonly string[]).includes(name)) throw new SecretInputError("不支持的设置名")
  writeEnvValue(path, name, value)
}

function writeEnvValue(path: string, name: string, value: string): void {
  const current = existsSync(path) ? readFileSync(path, "utf8") : ""
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`)
  writeFileSync(temporary, setEnvValue(current, name, value), { mode: 0o600 })
  chmodSync(temporary, 0o600)
  renameSync(temporary, path)
}
