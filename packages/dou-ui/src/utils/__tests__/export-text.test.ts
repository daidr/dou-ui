import { describe, expect, it, vi } from 'vitest'
import { fitExportText, wrapExportText } from '../export-text'

const width = (text: string) => text.length

const measure = (s: string) => (s === 'abc' ? 9 : s.length)

describe('export text', () => {
  it('preserves hard line breaks and non-breaking spaces, even at line ends', () => {
    expect(wrapExportText('a\r\n\r128\u00a0GB \n', 6, width)).toEqual(['a', '', '128\u00a0GB', ''])
    expect(wrapExportText('x 128\u00a0GB y', 6, width)).toEqual(['x', '128\u00a0GB', 'y'])
    expect(fitExportText('1\u00a0 ', 3, width, true)).toBe('1\u00a0…')
  })

  it('advances by at least one whole grapheme even in a zero-width column', () => {
    const parts = ['🇨🇳', '👩🏽‍💻', 'e\u0301', '葛\u{e0100}', '한']
    expect(wrapExportText(parts.join(''), 0, width)).toEqual(parts)
    expect(fitExportText('abc', 0, width)).toBe('')
  })

  it('checks the width at a word boundary even with non-monotonic shaping', () => {
    const lines = wrapExportText('abc defgh', 5, measure)
    expect(lines.every((line) => measure(line) <= 5)).toBe(true)
    expect(lines.join('').replaceAll(' ', '')).toBe('abcdefgh')
  })

  it('falls back to code points without Intl.Segmenter', () => {
    vi.stubGlobal('Intl', {})
    try {
      expect(wrapExportText('a📊𠮷', 2, width)).toEqual(['a', '📊', '𠮷'])
      expect(fitExportText('a📊b', 3, width)).toBe('a…')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
