import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const server = await createServer({
  configFile: `${root}playground/vite.config.ts`,
  root: `${root}test/browser`,
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
})
let browser
try {
  await server.listen()
  const address = server.httpServer.address()
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const page = await browser.newPage({
    viewport: { width: 360, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    window.layoutErrors = []
    window.addEventListener('error', (event) => window.layoutErrors.push(event.message))
  })
  await page.goto(`http://127.0.0.1:${address.port}/range-layout.html?extras`, { timeout: 90000 })
  const nav = page.locator('nav').first()
  await nav.waitFor()
  async function layout(width, font = '', zoom = 1) {
    const result = await page.locator('#app').evaluate(
      async (app, settings) => {
        app.style.width = `${settings.width}px`
        app.style.setProperty('--dou-font-size-md', settings.font)
        app.style.zoom = settings.zoom
        document.documentElement.dataset.douTheme = settings.font ? 'dark' : 'light'
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const failures = []
        for (const field of app.querySelectorAll('.is-range')) {
          const bounds = field.getBoundingClientRect()
          for (const input of field.querySelectorAll('input, [data-segment]')) {
            if (parseFloat(getComputedStyle(input).fontSize) < 16) failures.push('touch font')
            if (input.tagName === 'INPUT' && input.nextElementSibling?.textContent !== input.value)
              failures.push('formatted value')
            if (input.scrollWidth > input.clientWidth)
              failures.push(input.value || input.textContent)
          }
          const boxes = []
          for (const part of field.querySelectorAll(
            'svg, [data-segment], .dou-input-date__literal, .dou-date-picker__mirror',
          )) {
            const range = document.createRange()
            range.selectNodeContents(part)
            const rects =
              part.tagName === 'svg' ? [part.getBoundingClientRect()] : range.getClientRects()
            for (const rect of rects) {
              if (rect.left < bounds.left || rect.right > bounds.right)
                failures.push('outside field')
              if (
                boxes.some(
                  (box) =>
                    rect.top < box.bottom &&
                    rect.bottom > box.top &&
                    rect.left < box.right - 1 &&
                    rect.right > box.left + 1,
                )
              )
                failures.push(`overlap: ${part.textContent}`)
              boxes.push(rect)
            }
          }
        }
        for (const pager of app.querySelectorAll('nav')) {
          const [prev, next] = pager.querySelectorAll('.dou-pagination__step')
          if (prev.offsetTop !== next.offsetTop || pager.scrollWidth > pager.clientWidth)
            failures.push('pagination overflow')
          const current = pager.querySelector('[aria-current="page"]')
          if (!current || current.scrollWidth > current.clientWidth) failures.push('current page')
        }
        return failures
      },
      { width, font, zoom },
    )
    assert.deepEqual(result, [], `${width}px ${font} zoom=${zoom}`)
  }
  for (const width of [328, 358, 640, 328]) await layout(width)
  await layout(358, '20px', 2)
  await layout(640)
  assert.equal(await nav.locator('li').count(), 7)
  // The actual thresholds depend on platform fonts.
  const [wide, narrow] = await nav
    .locator('.dou-pagination__measures > span')
    .evaluateAll((rows) => rows.map((row) => row.offsetWidth))
  await nav.getByRole('button', { name: '第 54133 页' }).focus()
  await layout(Math.floor((wide + narrow) / 2))
  assert.equal(await nav.locator('li').count(), 5)
  assert.equal(await nav.locator(':focus').textContent(), '54132')
  const right = nav.locator('.dou-pagination__ellipsis').last()
  const list = page.getByRole('listbox')
  const jump = page.locator('.dou-pagination__jump input')
  async function assertActive(value) {
    const selected = await list.evaluate((el) => {
      const option = document.getElementById(el.getAttribute('aria-activedescendant'))
      const viewport = el.querySelector('.dou-virtual-list')
      const bounds = viewport.getBoundingClientRect()
      const box = option?.getBoundingClientRect()
      return {
        label: option?.textContent,
        visible: !!box && box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1,
        selected: option?.getAttribute('aria-selected'),
      }
    })
    assert.deepEqual(selected, { label: `第 ${value} 页`, visible: true, selected: 'true' })
  }
  // 945,867 touch rows exceed the maximum height of a native scroll area.
  await right.press('Enter')
  await list.waitFor()
  await page.keyboard.press('End')
  await assertActive(999999)
  await page.keyboard.press('PageUp')
  await assertActive(999992)
  await page.keyboard.press('Home')
  await assertActive(54133)
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  assert.equal(await nav.locator('[aria-current]').textContent(), '999999')
  await jump.fill('54132')
  await jump.press('Enter')
  await right.tap()
  await list.waitFor()
  const scroller = list.locator('.dou-virtual-list')
  // Cross a window boundary with incremental scrolling, preserving row order.
  const rows = await scroller.evaluate(async (el) => {
    const row = el.querySelector('[role="option"]').offsetHeight
    const step = Math.floor((el.scrollHeight - 2 * el.clientHeight) / row / 8)
    for (let i = 0; i < 9; i++) {
      el.scrollTop += step * row
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
    }
    return step * 9
  })
  await assertActive(54133 + rows)
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  const last = list.getByRole('option', { name: '第 999999 页', exact: true })
  await last.waitFor()
  await last.tap()
  assert.equal(await nav.locator('[aria-current]').textContent(), '999999')
  await jump.fill('54132')
  await jump.press('Enter')
  await nav.locator('.dou-pagination__ellipsis').first().press('Enter')
  await page.getByRole('listbox').waitFor()
  await layout(280)
  await page.getByRole('listbox').waitFor({ state: 'hidden' })
  assert.equal(await nav.locator('.dou-pagination__simple').count(), 1)
  assert.equal(await nav.locator(':focus').getAttribute('aria-label'), '上一页')
  await page.keyboard.press('Enter')
  assert.equal(await nav.locator('[aria-current]').textContent(), '54131')
  await nav.getByRole('button', { name: '下一页' }).tap()
  assert.equal(await nav.locator('[aria-current]').textContent(), '54132')

  for (const value of ['1', '1000000', '54132']) {
    await jump.fill(value)
    await jump.press('Enter')
    for (const width of [328, 358, 640]) await layout(width)
    assert.equal(await nav.locator('[aria-current]').textContent(), value)
    assert.equal(await nav.getByRole('button', { name: '上一页' }).isDisabled(), value === '1')
    assert.equal(
      await nav.getByRole('button', { name: '下一页' }).isDisabled(),
      value === '1000000',
    )
  }

  const segmented = page.locator('.dou-input-date').nth(2)
  const picker = page.locator('.dou-date-picker').nth(2)
  await segmented.locator('[data-type="second"]').first().focus()
  await layout(328)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowRight')
  assert.equal(await segmented.locator(':focus').getAttribute('data-field'), '1')
  assert.equal(await picker.locator('input').first().inputValue(), '2026-12-01 09:01:24')
  await picker.locator('input').first().focus()
  await page.keyboard.press('Tab')
  assert.equal(await picker.locator('input:focus').inputValue(), '2026-12-26 18:59:56')
  await picker.locator('input').last().tap()
  const panel = page.getByRole('dialog')
  for (const day of ['12', '15'])
    await panel
      .locator('.dou-calendar__day')
      .filter({ hasText: new RegExp(`^${day}$`) })
      .first()
      .tap()
  await panel.getByRole('button', { name: '确定' }).tap()
  assert.equal(await picker.locator('input:focus').inputValue(), '2026-12-12 09:01:24')
  assert.equal(await picker.locator('input').last().inputValue(), '2026-12-15 18:59:56')
  await segmented.locator('.dou-input-date__clear').tap()
  assert.equal(await segmented.locator(':focus').getAttribute('data-type'), 'year')
  assert.equal(await picker.locator('input').first().inputValue(), '')
  await page.locator('.dou-date-picker__clear').first().tap()
  assert.equal(await page.locator('.dou-date-picker input:focus').inputValue(), '')
  assert.deepEqual(await page.evaluate(() => window.layoutErrors), [])
  assert.deepEqual(errors, [])
  process.stdout.write('PASS range fields and pagination layout, focus, keyboard and touch\n')
} finally {
  await browser?.close()
  await server.close()
}
