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

// After stripping line breaks, HTML trims only tabs, form feeds and spaces.
// String.trim() would also drop non-breaking spaces and other Unicode text.
function stripEdges(text: string) {
  let start = 0
  let end = text.length
  while (start < end && /[\t\f ]/.test(text[start]!)) start++
  while (end > start && /[\t\f ]/.test(text[end - 1]!)) end--
  return text.slice(start, end)
}

function nativeValue(raw: string, type: string, multiple: unknown) {
  if (type === 'textarea') return raw.replace(/\r\n?/g, '\n')
  const text = raw.replace(/[\r\n]/g, '')
  if (type === 'email' && (multiple === '' || multiple))
    return text.split(',').map(stripEdges).join(',')
  return type === 'email' || type === 'url' ? stripEdges(text) : text
}

/** Match the value and capacity of the native control, not Form's code-point rules. */
export function fieldCount(value: string, attrs: Record<string, unknown>, type: string) {
  const text = nativeValue(String(value ?? ''), type, attrs.multiple)
  // HTML parses a non-negative integer (including zero); number inputs ignore maxlength.
  const limit = Number.parseInt(String(attrs.maxlength ?? attrs.maxLength), 10)
  if (type !== 'number' && limit >= 0 && limit <= 2147483647) return `${text.length} / ${limit}`
  return String(characters(text))
}
