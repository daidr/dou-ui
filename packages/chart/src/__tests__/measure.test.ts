import { describe, expect, it, vi } from 'vitest'
import { createTextMeasurer } from '../core/measure'

const width = (s: string) => s.length + (s.includes('… ') ? 2 : 0)

describe('label measurement', () => {
  it('checks the final label with its share, including when only the share fits', () => {
    const { fitText } = createTextMeasurer(width)
    const name = 'abcdefghi'
    expect(fitText(name, 10, '60%')).toBe('abc… 60%')
    expect(fitText(name, 7, '60%')).toBe('… 60%')
    expect(fitText(name, 4, '60%')).toBe('60%')
    expect(fitText(name, 0)).toBe('')
  })

  it('keeps full labels but not intermediate candidates, and clears them on demand', () => {
    const read = vi.fn<typeof width>((s) => s.length)
    const { fitText, measure, clear } = createTextMeasurer(read)
    const text = 'x'.repeat(500)
    expect(fitText(text, 12)).toBe('xxxxxxxxxxx…')
    expect(read.mock.calls.length).toBeLessThanOrEqual(11)
    const candidate = read.mock.calls[1]![0]
    read.mockClear()
    measure(text)
    expect(read).not.toHaveBeenCalled()
    measure(candidate)
    expect(read).toHaveBeenCalledOnce()
    clear()
    measure(text)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it.each([1, 500, 65537])(
    'bounds retained widths after 1000 updates with %i extra characters',
    (length) => {
      const read = vi.fn<typeof width>((s) => s.length)
      const { measure } = createTextMeasurer(read)
      const labels = Array.from({ length: 1000 }, (_, i) => `${i}${'x'.repeat(length)}`)
      labels.forEach(measure)
      read.mockClear()
      // Revisit newest first. Cache misses will evict older entries only.
      for (let i = labels.length - 1; i >= 0; i--) measure(labels[i]!)
      const hits = labels.length - read.mock.calls.length
      expect(hits).toBe(length === 1 ? 512 : length === 500 ? Math.floor(65536 / 503) : 0)
    },
  )
})
