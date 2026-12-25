import { fitExportText } from 'dou-ui'

/** Bound both the number of labels and the total length of retained strings. */
const MAX_LABELS = 512
const MAX_UNITS = 65536

export function createTextMeasurer(read: (text: string) => number) {
  const widths = new Map<string, number>()
  let units = 0
  function clear() {
    widths.clear()
    units = 0
  }
  function measure(text: string) {
    const cached = widths.get(text)
    if (cached !== undefined) return cached
    const width = read(text)
    if (text.length > MAX_UNITS) return width
    while (widths.size >= MAX_LABELS || units + text.length > MAX_UNITS) {
      const oldest = widths.keys().next().value!
      widths.delete(oldest)
      units -= oldest.length
    }
    widths.set(text, width)
    units += text.length
    return width
  }

  /** Keep a pie's share intact. Probe the complete string, not two independently
   * measured parts. Binary search visits each prefix once; don't retain them. */
  function fitText(text: string, width: number, share?: string) {
    const suffix = share ? ` ${share}` : ''
    const full = text + suffix
    if (measure(full) <= width) return full
    const fit = fitExportText(text, width, (prefix) => read(prefix + suffix), true)
    if (fit) return fit + suffix
    return measure(`…${suffix}`) <= width ? `…${suffix}` : (share ?? '')
  }
  return { measure, fitText, clear }
}
