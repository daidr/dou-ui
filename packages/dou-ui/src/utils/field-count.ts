let segmenter: Intl.Segmenter | undefined

// Without a native limit count user-perceived characters, falling back to
// code points on older engines. Don't allocate an array for long drafts.
function characters(text: string) {
  if (typeof Intl.Segmenter !== 'function') return [...text].length
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  let count = 0
  for (const _ of segmenter.segment(text)) count++
  return count
}

/** Match the value and capacity of the native control, not Form's code-point rules. */
export function fieldCount(value: string, attrs: Record<string, unknown>, type: string) {
  // Programmatic values may have line endings the DOM normalizes on assignment.
  const raw = String(value ?? '')
  const text = type === 'textarea' ? raw.replace(/\r\n?/g, '\n') : raw.replace(/[\r\n]/g, '')
  // HTML parses a non-negative integer (including zero); number inputs ignore maxlength.
  const limit = Number.parseInt(String(attrs.maxlength ?? attrs.maxLength), 10)
  if (type !== 'number' && limit >= 0 && limit <= 2147483647) return `${text.length} / ${limit}`
  return String(characters(text))
}
