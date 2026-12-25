type Measure = (text: string) => number

let segmenter: Intl.Segmenter | undefined

/** UTF-16 offsets, including both ends. Older engines still keep code points intact. */
function boundaries(text: string) {
  const offsets = [0]
  if (typeof Intl.Segmenter === 'function') {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { index, segment } of segmenter.segment(text)) offsets.push(index + segment.length)
  } else {
    for (const char of text) offsets.push(offsets[offsets.length - 1]! + char.length)
  }
  return offsets
}

/** Only return a nonempty prefix that was actually measured to fit. */
function lastFit(lo: number, hi: number, fits: (end: number) => boolean) {
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Unlike trimEnd(), preserve non-breaking spaces, including U+202F. */
function trimEnd(text: string) {
  let end = text.length
  while (end && SPACE.test(text[end - 1]!)) end--
  return text.slice(0, end)
}

/** Fits one line, including the ellipsis. `more` forces it when other lines follow. */
export function fitExportText(text: string, max: number, measure: Measure, more = false) {
  if (max <= 0) return ''
  if (!more && measure(text) <= max) return text
  if (more) text = trimEnd(text)
  const offsets = boundaries(text)
  const candidate = (end: number) => `${text.slice(0, offsets[end])}…`
  const end = lastFit(0, offsets.length - 1, (i) => measure(candidate(i)) <= max)
  return end ? candidate(end) : ''
}

const WIDE = /[⺀-鿿가-힯豈-﫿︰-﹏＀-￯\p{Script=Han}]/u
const SPACE = /^[ \t\f\v\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]$/u
const GLUE = /[\u00a0\u2007\u202f\u2060\ufeff]/u

/** Wrap at spaces or between CJK characters, breaking overlong words only as needed. */
export function wrapExportText(text: string, max: number, measure: Measure) {
  const lines: string[] = []
  for (const raw of text.split(/\r\n?|\n/)) {
    const paragraph = trimEnd(raw)
    if (!paragraph || measure(paragraph) <= max) {
      lines.push(paragraph)
      continue
    }
    const offsets = boundaries(paragraph)
    const slice = (from: number, to: number) => paragraph.slice(offsets[from], offsets[to])
    const char = (i: number) => slice(i, i + 1)
    const space = (i: number) => SPACE.test(char(i))
    const canBreak = (i: number) => {
      const left = char(i - 1)
      const right = char(i)
      if (GLUE.test(left) || GLUE.test(right)) return false
      return SPACE.test(left) || SPACE.test(right) || WIDE.test(left) || WIDE.test(right)
    }
    const count = offsets.length - 1
    let start = 0
    while (start < count) {
      // Grow from the start of this line instead of probing the entire remaining
      // word at every break. Widths include kerning and ligatures.
      const fits = (end: number) => measure(slice(start, end)) <= max
      let lo = start
      let hi = start + 1
      while (hi < count && fits(hi)) {
        lo = hi
        hi = Math.min(count, start + (hi - start) * 2)
      }
      const fit = lastFit(lo, hi === count ? count : hi - 1, fits)
      let end = fit
      if (end < count) {
        while (end > start && !canBreak(end)) end--
        // One indivisible grapheme can be wider than the box. Always advance.
        if (end === start) end = Math.max(start + 1, fit)
      }
      let visible = end
      while (visible > start && space(visible - 1)) visible--
      // A shorter word boundary need not be narrower after shaping.
      if (visible > start && visible < fit && !fits(visible)) {
        end = visible = Math.max(start + 1, lastFit(start, visible - 1, fits))
      }
      if (visible > start) lines.push(slice(start, visible))
      start = end
      while (start < count && space(start)) start++
    }
  }
  return lines
}
