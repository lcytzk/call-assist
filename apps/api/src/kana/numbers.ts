/**
 * Digits and counters to kana, with the sound changes a person has to get right on the phone
 * (いっぽん / さんぼん / ろっぽん, はっぷん, ひとり, ついたち, よじ, しちじ, くじ ...). Table-driven:
 * a counter lists only what differs from its plain reading.
 */

type Kind = "digit" | "place" | "unit" | "nan"
interface Piece {
  r: string
  kind: Kind
  digit?: number
}

const DIGIT_READING = ["ぜろ", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう"]
const KANJI_DIGITS: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const KANJI_PLACES: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
const KANJI_UNITS: Record<string, number> = { 万: 1e4, 億: 1e8, 兆: 1e12 }
const MAX_SAFE_GROUPS = 1e16

const HUNDREDS = ["", "ひゃく", "にひゃく", "さんびゃく", "よんひゃく", "ごひゃく", "ろっぴゃく", "ななひゃく", "はっぴゃく", "きゅうひゃく"]
const THOUSANDS = ["", "せん", "にせん", "さんぜん", "よんせん", "ごせん", "ろくせん", "ななせん", "はっせん", "きゅうせん"]
const UNIT_READING: Record<number, string> = { 1e4: "まん", 1e8: "おく", 1e12: "ちょう" }

function groupPieces(value: number, beforeUnit: boolean): Piece[] {
  const pieces: Piece[] = []
  const thousands = Math.floor(value / 1000)
  const hundreds = Math.floor(value / 100) % 10
  const tens = Math.floor(value / 10) % 10
  const ones = value % 10
  if (thousands) pieces.push({ r: thousands === 1 && beforeUnit ? "いっせん" : THOUSANDS[thousands], kind: "place" })
  if (hundreds) pieces.push({ r: HUNDREDS[hundreds], kind: "place" })
  if (tens) pieces.push({ r: tens === 1 ? "じゅう" : `${DIGIT_READING[tens]}じゅう`, kind: "place" })
  if (ones) pieces.push({ r: DIGIT_READING[ones], kind: "digit", digit: ones })
  return pieces
}

export function cardinalPieces(value: number): Piece[] {
  if (value === 0) return [{ r: "ぜろ", kind: "digit", digit: 0 }]
  const pieces: Piece[] = []
  let rest = value
  for (const unit of [1e12, 1e8, 1e4]) {
    const group = Math.floor(rest / unit)
    rest -= group * unit
    if (!group) continue
    if (group === 1 && unit === 1e12) pieces.push({ r: "いっちょう", kind: "unit" })
    else if (group === 1) pieces.push({ r: `いち${UNIT_READING[unit]}`, kind: "unit" })
    else pieces.push(...groupPieces(group, true), { r: UNIT_READING[unit], kind: "unit" })
  }
  pieces.push(...groupPieces(rest, false))
  return pieces
}

export function readInteger(value: number): string {
  return cardinalPieces(value).map((piece) => piece.r).join("")
}

export function readDigitsOneByOne(digits: string): string {
  return [...digits].map((digit) => DIGIT_READING[Number(digit)]).join("")
}

type EndClass = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "100" | "1000" | "10000" | "oku" | "cho" | "nan" | "0"

function endClass(pieces: Piece[]): EndClass {
  const last = pieces[pieces.length - 1]
  if (last.kind === "nan") return "nan"
  if (last.kind === "digit") return String(last.digit) as EndClass
  const r = last.r
  if (r.endsWith("じゅう")) return "10"
  if (r.endsWith("ゃく")) return "100"
  if (r.endsWith("せん") || r.endsWith("ぜん")) return "1000"
  if (r.endsWith("まん")) return "10000"
  if (r.endsWith("おく")) return "oku"
  return "cho"
}

const GEMINATE_ENDS: EndClass[] = ["1", "6", "8", "10", "100"]
const NASAL_ENDS: EndClass[] = ["3", "1000", "10000", "nan"]

function geminate(reading: string): string {
  return reading.replace(/(いち|ろく|はち|じゅう|ゃく)$/, (match) => ({ いち: "いっ", ろく: "ろっ", はち: "はっ", じゅう: "じゅっ", ゃく: "ゃっ" })[match]!)
}

interface Rule {
  r: string
  gem?: true
}

interface Counter {
  /** Surface after the number. */
  s: string
  r: string
  /** Replaces the reading of the last digit (4 は 時 で よ). */
  digit?: Partial<Record<number, string>>
  by?: Partial<Record<EndClass, Rule>>
  /** A whole reading for a value, when the counter has irregular ones (ひとり, ついたち). */
  special?: (value: number) => string | undefined
  /** Other readings people also say; the reader marks the chunk as uncertain. */
  alts?: (value: number) => string[]
  /** Suffix added after the counter reading (時半 is 時 + はん). */
  after?: string
}

/** ほ / ひ / は row: p after gemination, b after ん. */
function hRow(p: string, b: string, four?: string): Counter["by"] {
  const by: Counter["by"] = {}
  for (const end of GEMINATE_ENDS) by[end] = { r: p, gem: true }
  for (const end of NASAL_ENDS) by[end] = { r: b }
  if (four) by["4"] = { r: four }
  return by
}

/** か / さ / た row: only gemination changes it. */
function gemRow(r: string, ends: EndClass[], voiced?: { ends: EndClass[]; r: string }): Counter["by"] {
  const by: Counter["by"] = {}
  for (const end of ends) by[end] = { r, gem: true }
  if (voiced) for (const end of voiced.ends) by[end] = { r: voiced.r }
  return by
}

const DAYS = ["", "ついたち", "ふつか", "みっか", "よっか", "いつか", "むいか", "なのか", "ようか", "ここのか", "とおか"]
const TSU = ["", "ひとつ", "ふたつ", "みっつ", "よっつ", "いつつ", "むっつ", "ななつ", "やっつ", "ここのつ", "とお"]

function dayReading(value: number): string | undefined {
  if (value >= 1 && value <= 10) return DAYS[value]
  if (value === 20) return "はつか"
  if (value > 10 && value % 10 === 4 && value < 100) return `${readInteger(value - 4)}よっか`
  return undefined
}

const COUNTER_LIST: Counter[] = [
  { s: "円", r: "えん", digit: { 4: "よ" } },
  { s: "時間", r: "じかん", digit: { 4: "よ", 9: "く" } },
  { s: "時半", r: "じ", digit: { 4: "よ", 7: "しち", 9: "く" }, after: "はん" },
  { s: "時", r: "じ", digit: { 4: "よ", 7: "しち", 9: "く" } },
  { s: "分", r: "ふん", by: hRow("ぷん", "ぷん", "ぷん") },
  { s: "秒", r: "びょう" },
  {
    s: "日間",
    r: "かん",
    special: (value) => {
      const day = value === 1 ? "いちにち" : dayReading(value) ?? `${readInteger(value)}にち`
      return day ? `${day}かん` : undefined
    },
  },
  {
    s: "日",
    r: "にち",
    digit: { 7: "しち", 9: "く" },
    special: dayReading,
  },
  { s: "週間", r: "しゅうかん", by: gemRow("しゅうかん", ["1", "8", "10"]) },
  { s: "月", r: "がつ", digit: { 4: "し", 7: "しち", 9: "く" } },
  { s: "年", r: "ねん", digit: { 4: "よ" }, alts: (value) => (value % 10 === 7 ? [replaceLast(`${readInteger(value)}ねん`, "なな", "しち")] : value % 10 === 9 ? [replaceLast(`${readInteger(value)}ねん`, "きゅう", "く")] : []) },
  {
    s: "人",
    r: "にん",
    digit: { 4: "よ" },
    special: (value) => (value === 1 ? "ひとり" : value === 2 ? "ふたり" : undefined),
    alts: (value) => (value % 10 === 7 ? [replaceLast(`${readInteger(value)}にん`, "なな", "しち")] : []),
  },
  { s: "名様", r: "めいさま" },
  { s: "名", r: "めい" },
  { s: "様", r: "さま" },
  { s: "個", r: "こ", by: gemRow("こ", GEMINATE_ENDS) },
  { s: "回", r: "かい", by: gemRow("かい", GEMINATE_ENDS) },
  { s: "階", r: "かい", by: gemRow("かい", GEMINATE_ENDS, { ends: ["3", "nan"], r: "がい" }) },
  { s: "枚", r: "まい" },
  { s: "台", r: "だい" },
  { s: "件", r: "けん", by: gemRow("けん", GEMINATE_ENDS) },
  { s: "軒", r: "けん", by: gemRow("けん", GEMINATE_ENDS, { ends: ["3", "nan"], r: "げん" }) },
  { s: "本", r: "ほん", by: hRow("ぽん", "ぼん") },
  { s: "杯", r: "はい", by: hRow("ぱい", "ばい") },
  { s: "匹", r: "ひき", by: hRow("ぴき", "びき") },
  { s: "泊", r: "はく", by: hRow("ぱく", "ぱく") },
  { s: "歳", r: "さい", by: gemRow("さい", ["1", "8", "10", "100"]), special: (value) => (value === 20 ? "はたち" : undefined) },
  { s: "才", r: "さい", by: gemRow("さい", ["1", "8", "10", "100"]), special: (value) => (value === 20 ? "はたち" : undefined) },
  { s: "脚", r: "きゃく", by: gemRow("きゃく", ["1", "6", "8", "10", "100"]) },
  { s: "組", r: "くみ", special: (value) => (value === 1 ? "ひとくみ" : value === 2 ? "ふたくみ" : undefined) },
  { s: "冊", r: "さつ", by: gemRow("さつ", ["1", "8", "10", "100"]) },
  { s: "足", r: "そく", by: gemRow("そく", ["1", "8", "10", "100"], { ends: ["3", "nan"], r: "ぞく" }) },
  { s: "缶", r: "かん", by: gemRow("かん", GEMINATE_ENDS) },
  { s: "倍", r: "ばい" },
  { s: "度", r: "ど" },
  { s: "割", r: "わり" },
  { s: "番地", r: "ばんち" },
  { s: "番", r: "ばん" },
  { s: "号室", r: "ごうしつ" },
  { s: "号", r: "ごう" },
  { s: "丁目", r: "ちょうめ", by: gemRow("ちょうめ", ["1", "8", "10"]) },
  { s: "つ", r: "つ", special: (value) => (value >= 1 && value <= 10 ? TSU[value] : undefined) },
  { s: "％", r: "ぱーせんと" },
  { s: "%", r: "ぱーせんと" },
  { s: "kg", r: "きろぐらむ" },
  { s: "km", r: "きろめーとる" },
  { s: "cm", r: "せんち" },
  { s: "mm", r: "みり" },
  { s: "ml", r: "みりりっとる" },
  { s: "m", r: "めーとる" },
  { s: "g", r: "ぐらむ" },
  { s: "L", r: "りっとる" },
  { s: "℃", r: "ど" },
  { s: "キロ", r: "きろ" },
  { s: "ミリ", r: "みり" },
]
COUNTER_LIST.sort((a, b) => b.s.length - a.s.length)

function replaceLast(text: string, from: string, to: string): string {
  const index = text.lastIndexOf(from)
  return index < 0 ? text : text.slice(0, index) + to + text.slice(index + from.length)
}

function applyCounter(pieces: Piece[], value: number | undefined, counter: Counter): string {
  if (value !== undefined) {
    const special = counter.special?.(value)
    if (special) return special + (counter.after ?? "")
  }
  const parts = pieces.map((piece) => ({ ...piece }))
  const last = parts[parts.length - 1]
  if (last.kind === "digit" && last.digit && counter.digit?.[last.digit]) last.r = counter.digit[last.digit]!
  const rule = counter.by?.[endClass(parts)]
  if (rule?.gem) last.r = geminate(last.r)
  return parts.map((piece) => piece.r).join("") + (rule?.r ?? counter.r) + (counter.after ?? "")
}

const FULLWIDTH_OFFSET = 0xfee0
function asciiDigits(text: string): string {
  return text.replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - FULLWIDTH_OFFSET))
}

const ARABIC = /^[0-9０-９]+(?:[,，][0-9０-９]{3})*(?:[.．][0-9０-９]+)?/
const KANJI_NUMBER = /^[〇零一二三四五六七八九十百千万億兆]+/
const ARABIC_WITH_UNITS = /^[0-9０-９,，]+[十百千万億兆][0-9０-９,，〇零一二三四五六七八九十百千万億兆]*/
const PHONE = /^[0-9０-９]{2,4}[-ー−‐－][0-9０-９]{2,4}[-ー−‐－][0-9０-９]{3,4}/
const CLOCK = /^([0-9０-９]{1,2})[:：]([0-9０-９]{2})/
const YEN_SIGN = /^[¥￥]/
const KANJI_CHAR = /[㐀-鿿]/
const AFTER_COUNTER_OK = /[半間目様前後以中ほぐ]/

function parseKanjiNumber(text: string): number | undefined {
  if (/^[〇零一二三四五六七八九]+$/.test(text) && text.length > 1) return Number([...text].map((char) => KANJI_DIGITS[char]).join(""))
  let total = 0
  let section = 0
  let current = 0
  for (const char of text.match(/[0-9０-９,，]+|./g) ?? []) {
    if (/^[0-9０-９,，]+$/.test(char)) current = Number(asciiDigits(char).replace(/[,，]/g, ""))
    else if (char in KANJI_DIGITS) current = current * 10 + KANJI_DIGITS[char]
    else if (char in KANJI_PLACES) {
      section += (current || 1) * KANJI_PLACES[char]
      current = 0
    } else if (char in KANJI_UNITS) {
      total += (section + current || 1) * KANJI_UNITS[char]
      section = 0
      current = 0
    }
  }
  const value = total + section + current
  return Number.isFinite(value) ? value : undefined
}

export interface NumberMatch {
  length: number
  reading: string
  /** Other readings that are also said, so the chunk should be shown as uncertain. */
  alts: string[]
}

function counterAt(text: string, index: number): Counter | undefined {
  const rest = text.slice(index)
  const counter = COUNTER_LIST.find((candidate) => rest.startsWith(candidate.s))
  return counter
}

function counterAllowed(text: string, counter: Counter, end: number, numberIsKanji: boolean): boolean {
  if (/^[a-zA-ZＬ]/.test(counter.s) && /^[a-zA-Z]/.test(text[end] ?? "")) return false
  if (!numberIsKanji) return true
  const next = text[end]
  if (!next || !KANJI_CHAR.test(next)) return true
  return AFTER_COUNTER_OK.test(next) || /[〇零一二三四五六七八九十百千万億兆]/.test(next) || ("日月年時分".includes(counter.s) && /[〇零一二三四五六七八九十百千万億兆]/.test(next))
}

/** Reads the number (and counter, if one follows) that starts at `index`; undefined when there is none. */
export function readNumberAt(text: string, index: number): NumberMatch | undefined {
  const rest = text.slice(index)

  const clock = CLOCK.exec(rest)
  if (clock) {
    const hour = Number(asciiDigits(clock[1]))
    const minute = Number(asciiDigits(clock[2]))
    const hourReading = applyCounter(cardinalPieces(hour), hour, counterAt("時", 0)!)
    const minuteReading = minute === 0 ? "" : applyCounter(cardinalPieces(minute), minute, counterAt("分", 0)!)
    return { length: clock[0].length, reading: hourReading + minuteReading, alts: [] }
  }

  const phone = PHONE.exec(rest)
  if (phone) {
    const groups = asciiDigits(phone[0]).split(/[-ー−‐－]/)
    return { length: phone[0].length, reading: groups.map((group) => readDigitsOneByOne(group)).join("の"), alts: [] }
  }

  let offset = 0
  let forcedCounter: Counter | undefined
  if (YEN_SIGN.test(rest)) {
    offset = 1
    forcedCounter = counterAt("円", 0)
  }
  const body = rest.slice(offset)

  const nanMatch = body.startsWith("何") ? "何" : undefined
  const mixed = ARABIC_WITH_UNITS.exec(body)
  const arabic = mixed ? undefined : ARABIC.exec(body)
  const kanji = arabic || nanMatch ? undefined : mixed ?? KANJI_NUMBER.exec(body)
  const token = nanMatch ?? arabic?.[0] ?? kanji?.[0]
  if (!token) return undefined

  const numberEnd = index + offset + token.length
  const counter = forcedCounter ? undefined : counterAt(text, numberEnd)
  const counterLength = counter?.s.length ?? 0
  const end = numberEnd + counterLength
  const chosenCounter = forcedCounter ?? (counter && counterAllowed(text, counter, end, Boolean(kanji || nanMatch)) ? counter : undefined)

  if (nanMatch) {
    if (!chosenCounter) return undefined
    const reading = applyCounter([{ r: "なん", kind: "nan" }], undefined, chosenCounter)
    return { length: offset + 1 + counterLength, reading, alts: [] }
  }

  if (kanji && !chosenCounter && kanji[0].length < 2) return undefined

  let integerText: string
  let fraction = ""
  if (arabic) {
    const normalized = asciiDigits(token).replace(/[,，]/g, "")
    ;[integerText, fraction = ""] = normalized.split(/[.．]/)
  } else {
    const parsed = parseKanjiNumber(token)
    if (parsed === undefined) return undefined
    integerText = String(parsed)
  }

  const hasCommas = /[,，]/.test(token)
  const length = offset + token.length + (chosenCounter ? counterLength : 0)
  const leadingZero = integerText.length > 1 && integerText.startsWith("0")
  const digitByDigit = !fraction && !hasCommas && !chosenCounter && Boolean(arabic) && (integerText.length >= 5 || leadingZero)
  if (digitByDigit || integerText.length > 16 || Number(integerText) >= MAX_SAFE_GROUPS) {
    return { length, reading: readDigitsOneByOne(integerText), alts: [] }
  }

  const value = Number(integerText)
  const pieces = cardinalPieces(value)
  let reading: string
  let alts: string[] = []
  if (chosenCounter) {
    reading = applyCounter(pieces, value, chosenCounter)
    alts = chosenCounter.alts?.(value) ?? []
    if (kanji && chosenCounter.s === "分" && value === 10) alts = ["じゅうぶん"]
    if (chosenCounter.s === "日" && value === 1) {
      const monthBefore = /月\s*$/.test(text.slice(0, index))
      const days = chosenCounter.special!(1)!
      if (!monthBefore) {
        reading = "いちにち"
        alts = [days]
      } else alts = ["いちにち"]
    }
  } else {
    reading = pieces.map((piece) => piece.r).join("")
  }
  if (fraction) reading += `てん${readDigitsOneByOne(fraction)}`
  return { length, reading, alts: alts.filter((alt) => alt !== reading) }
}
