import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))

function rule(component: string, selector: string) {
  const css = readFileSync(resolve(here, `components/${component}.css`), 'utf8')
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf('}', start))
}

describe('control text', () => {
  it.each([
    ['button', '.dou-button'],
    ['tag', '.dou-tag'],
    ['select', '.dou-select__placeholder'],
    ['collapse', '.dou-collapse__trigger'],
    ['transfer', '.dou-transfer__title'],
  ])('does not force a one-em line height on %s text', (component, selector) => {
    expect(rule(component, selector)).not.toMatch(/line-height:\s*1\s*;/)
  })

  it('lets the transfer header grow when the title wraps inside the clipped list', () => {
    const header = rule('transfer', '.dou-transfer__header')
    expect(header).toMatch(/min-height:\s*40px/)
    expect(header).not.toMatch(/\sheight:/)
    expect(header).toMatch(/flex-grow:\s*1/)
  })

  it('keeps both transfer panels aligned at the two-column breakpoint', () => {
    const list = rule('transfer', '.dou-transfer__list')
    expect(list).toMatch(/box-sizing:\s*border-box/)
    expect(list).toMatch(/align-self:\s*stretch/)
  })

  it.each(['transfer', 'collapse'])('can wrap a long unbroken %s title', (component) => {
    expect(rule(component, `.dou-${component}__title`)).toMatch(/overflow-wrap:\s*anywhere/)
  })
})
