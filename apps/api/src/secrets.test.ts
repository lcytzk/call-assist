import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { EnvFileSecrets, SecretInputError, parseEnvFile, saveSecret, saveSetting, setEnvValue, validateSecretInput } from "./secrets.ts"

function tempEnvPath(): string {
  return join(mkdtempSync(join(tmpdir(), "call-assist-env-")), ".env.local")
}

describe("setEnvValue", () => {
  it("replaces an existing assignment and keeps everything else", () => {
    const text = "# keys\nELEVENLABS_API_KEY=\nSONIOX_API_KEY=old\n# end\n"
    expect(setEnvValue(text, "SONIOX_API_KEY", "new")).toBe("# keys\nELEVENLABS_API_KEY=\nSONIOX_API_KEY=new\n# end\n")
  })

  it("appends when the name is missing, adding the newline the file lacked", () => {
    expect(setEnvValue("# keys", "DEEPSEEK_API_KEY", "abc")).toBe("# keys\nDEEPSEEK_API_KEY=abc\n")
    expect(setEnvValue("", "DEEPSEEK_API_KEY", "abc")).toBe("DEEPSEEK_API_KEY=abc\n")
  })

  it("ignores commented-out assignments", () => {
    expect(setEnvValue("# DEEPSEEK_API_KEY=x\n", "DEEPSEEK_API_KEY", "abc")).toBe("# DEEPSEEK_API_KEY=x\nDEEPSEEK_API_KEY=abc\n")
  })

  it("collapses duplicate assignments so the last one cannot win", () => {
    expect(parseEnvFile(setEnvValue("DEEPSEEK_API_KEY=a\nexport DEEPSEEK_API_KEY = b\n", "DEEPSEEK_API_KEY", "c")).DEEPSEEK_API_KEY).toBe("c")
  })
})

describe("validateSecretInput", () => {
  it("trims the value and accepts only the four key names", () => {
    expect(validateSecretInput("SONIOX_API_KEY", "  abc123  ")).toEqual({ name: "SONIOX_API_KEY", value: "abc123" })
    expect(() => validateSecretInput("PATH", "abc")).toThrow(SecretInputError)
    expect(() => validateSecretInput("DEEPSEEK_MODEL", "abc")).toThrow(SecretInputError)
    expect(() => validateSecretInput(undefined, "abc")).toThrow(SecretInputError)
  })

  it("rejects empty, long and unsafe values", () => {
    for (const value of ["", "   ", "a b", "a\nb", "a#b", 'a"b', "a'b", "a".repeat(501), 5, undefined]) {
      expect(() => validateSecretInput("SONIOX_API_KEY", value)).toThrow(SecretInputError)
    }
    expect(validateSecretInput("SONIOX_API_KEY", "a".repeat(500)).value).toHaveLength(500)
  })
})

describe("saveSecret", () => {
  it("creates the file with mode 0600 and the reader sees the key at once", () => {
    const path = tempEnvPath()
    const reader = new EnvFileSecrets(path, {})
    expect(reader.get("DEEPSEEK_API_KEY")).toBeUndefined()
    saveSecret(path, "DEEPSEEK_API_KEY", "abc")
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(reader.get("DEEPSEEK_API_KEY")).toBe("abc")
  })

  it("replaces in place, keeps comments and the mode", () => {
    const path = tempEnvPath()
    writeFileSync(path, "# mine\nDEEPSEEK_API_KEY=old\nDEEPSEEK_MODEL=x\n", { mode: 0o644 })
    saveSecret(path, "DEEPSEEK_API_KEY", "new")
    expect(readFileSync(path, "utf8")).toBe("# mine\nDEEPSEEK_API_KEY=new\nDEEPSEEK_MODEL=x\n")
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it("leaves the file untouched when the input is rejected", () => {
    const path = tempEnvPath()
    writeFileSync(path, "DEEPSEEK_API_KEY=old\n")
    expect(() => saveSecret(path, "DEEPSEEK_API_KEY", "bad value")).toThrow(SecretInputError)
    expect(readFileSync(path, "utf8")).toBe("DEEPSEEK_API_KEY=old\n")
  })
})

describe("saveSetting", () => {
  it("writes the detected region but is not reachable as a key input", () => {
    const path = tempEnvPath()
    writeFileSync(path, "DASHSCOPE_API_KEY=k\n")
    saveSetting(path, "DASHSCOPE_REGION", "cn")
    expect(readFileSync(path, "utf8")).toBe("DASHSCOPE_API_KEY=k\nDASHSCOPE_REGION=cn\n")
    expect(() => validateSecretInput("DASHSCOPE_REGION", "cn")).toThrow(SecretInputError)
    expect(() => saveSetting(path, "PATH", "x")).toThrow(SecretInputError)
  })
})
