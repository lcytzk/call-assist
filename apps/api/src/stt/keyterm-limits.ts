export const MAX_KEYTERMS = 50
export const MAX_KEYTERM_LENGTH = 20

export function usableKeyterms(keyterms: string[] | undefined): { used: string[]; dropped: string[] } {
  const used: string[] = []
  const dropped: string[] = []
  for (const term of keyterms ?? []) {
    const trimmed = term.trim()
    if (!trimmed) continue
    if (trimmed.length > MAX_KEYTERM_LENGTH || used.length >= MAX_KEYTERMS) dropped.push(trimmed)
    else if (!used.includes(trimmed)) used.push(trimmed)
  }
  return { used, dropped }
}
