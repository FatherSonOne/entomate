interface SearchLine {
  text: string
  hidden?: boolean
}

export interface MatchRange {
  start: number
  end: number
  match: number
}

/** Locate literal, case-insensitive phrases, including across caption breaks. */
export function findRoomTranscriptMatches(lines: readonly SearchLine[], query: string) {
  const matches: { lineIndex: number }[] = []
  const ranges = new Map<number, MatchRange[]>()
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return { matches, ranges }

  // Keep offsets in the original strings for highlighting. A hidden caption
  // breaks the searchable text so a phrase cannot match across a redaction.
  let offset = 0
  const sources = lines.map(line => {
    const content = line.hidden ? '\0' : line.text
    const source = { start: offset, content, hidden: line.hidden }
    offset += content.length + 1
    return source
  })
  const text = sources.map(source => source.content).join('\n')
  const pattern = words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
  let lineIndex = 0
  for (const match of text.matchAll(new RegExp(pattern, 'giu'))) {
    const start = match.index
    const end = start + match[0].length
    while ((sources[lineIndex + 1]?.start ?? Infinity) <= start) lineIndex++
    const ordinal = matches.push({ lineIndex }) - 1
    for (let index = lineIndex; index < sources.length; index++) {
      const source = sources[index]
      if (!source || source.start >= end) break
      const from = Math.max(0, start - source.start)
      const to = Math.min(source.content.length, end - source.start)
      if (from >= to || source.hidden) continue
      const range = { start: from, end: to, match: ordinal }
      const existing = ranges.get(index)
      if (existing) existing.push(range)
      else ranges.set(index, [range])
    }
  }
  return { matches, ranges }
}
