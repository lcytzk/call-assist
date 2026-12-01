import { readFileSync } from "node:fs"
import { join } from "node:path"

function readTable(file: string): [string, string][] {
  return readFileSync(join(import.meta.dirname, file), "utf8")
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => {
      const [surface, reading = ""] = line.split("\t")
      return [surface, reading.trim()] as [string, string]
    })
}

export const userDictionary: ReadonlyMap<string, string> = new Map(readTable("user-dict.tsv"))

export const heteronyms: ReadonlyMap<string, readonly string[]> = new Map(readTable("heteronyms.tsv").map(([surface, readings]) => [surface, readings.split("|")]))

const longestFirst = (a: string, b: string) => b.length - a.length
const userSurfaces = [...userDictionary.keys()].sort(longestFirst)

export function userDictionaryMatchAt(text: string, index: number): { surface: string; reading: string } | undefined {
  for (const surface of userSurfaces) {
    if (text.startsWith(surface, index)) return { surface, reading: userDictionary.get(surface)! }
  }
  return undefined
}

export const MAX_HETERONYM_LENGTH = Math.max(...[...heteronyms.keys()].map((surface) => surface.length))

export const heteronymLemmas: ReadonlyMap<string, readonly string[]> = new Map(readTable("heteronym-lemmas.tsv").map(([lemma, readings]) => [lemma, readings.split("|")]))

/** Suffixes are normally left to the analyzer; these are the ones whose reading is a real choice. */
export const HETERONYM_SUFFIXES: ReadonlySet<string> = new Set(["行き"])
