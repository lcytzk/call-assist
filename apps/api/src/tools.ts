import { execFile } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { Adb } from "./adb.ts"
import type { ToolInfo } from "./types.ts"

const EXTRA_DIRS = [
  join(homedir(), "homebrew", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  join(homedir(), "Library", "Android", "sdk", "platform-tools"),
]

export function findExecutable(name: string, envOverride?: string): string | undefined {
  if (envOverride && existsSync(envOverride)) return envOverride
  const dirs = [...(process.env.PATH ?? "").split(delimiter), ...EXTRA_DIRS]
  for (const dir of dirs) {
    if (!dir) continue
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

export function parseScrcpyVersion(output: string): string | undefined {
  return output.match(/^scrcpy\s+(\d+\.\d+(?:\.\d+)?)/m)?.[1]
}

function execText(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 8000 }, (error, stdout, stderr) =>
      error ? reject(new Error((stderr || error.message).trim())) : resolve(stdout),
    )
  })
}

export function findScrcpyServerJar(scrcpyPath: string): string | undefined {
  const candidates: string[] = []
  if (process.env.SCRCPY_SERVER_PATH) candidates.push(process.env.SCRCPY_SERVER_PATH)
  for (const resolved of [scrcpyPath, safeRealpath(scrcpyPath)]) {
    candidates.push(join(dirname(dirname(resolved)), "share", "scrcpy", "scrcpy-server"))
  }
  return candidates.find((candidate) => existsSync(candidate))
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

export interface ScrcpyTools {
  info: ToolInfo & { serverPath?: string }
  version?: string
  serverPath?: string
}

export async function locateScrcpy(): Promise<ScrcpyTools> {
  const path = findExecutable("scrcpy", process.env.SCRCPY_PATH)
  if (!path) return { info: { available: false, error: "找不到 scrcpy（brew install scrcpy）" } }
  try {
    const version = parseScrcpyVersion(await execText(path, ["--version"]))
    if (!version) return { info: { available: false, path, error: "无法从 scrcpy --version 读出版本号" } }
    const serverPath = findScrcpyServerJar(path)
    if (!serverPath) {
      return { info: { available: false, path, version, error: "找不到 scrcpy-server（可用 SCRCPY_SERVER_PATH 指定）" } }
    }
    return { info: { available: true, path, version, serverPath }, version, serverPath }
  } catch (error) {
    return { info: { available: false, path, error: String(error instanceof Error ? error.message : error) } }
  }
}

export async function locateAdb(): Promise<{ info: ToolInfo; adb?: Adb }> {
  const path = findExecutable("adb", process.env.ADB_PATH)
  if (!path) return { info: { available: false, error: "找不到 adb（brew install android-platform-tools）" } }
  const adb = new Adb(path)
  try {
    const { stdout } = await adb.run(["version"], 5000)
    const version = stdout.match(/Android Debug Bridge version (\S+)/)?.[1]
    return { info: { available: true, path, version }, adb }
  } catch (error) {
    return { info: { available: false, path, error: String(error instanceof Error ? error.message : error) } }
  }
}
