// Real fonts, Canvas and layout: compare a running instance to a fresh mount.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const server = await createServer({
  configFile: `${root}vitest.config.ts`,
  root: `${root}test/data-fonts`,
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  async function open(params = {}) {
    const query = new URLSearchParams(params)
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/index.html?${query}`)
    await page.locator('.dou-dashboard-table').waitFor()
    if ('async' in params) await page.evaluate(() => window.dispatchEvent(new Event('rows')))
    await page.locator('td').first().waitFor()
  }
  async function layout(newSize, newFamily) {
    return page.evaluate(
      async ({ size, family }) => {
        const style = document.documentElement.style
        if (size) style.setProperty('--dou-font-size-sm', size)
        if (family) style.setProperty('--dou-font-family', family)
        await new Promise(requestAnimationFrame)
        await document.fonts.ready
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const cells = Array.from(document.querySelectorAll('.dou-sheet__text')).filter(
          (el) => el.textContent,
        )
        return {
          numbers: cells.map((el) => el.textContent),
          clipped: cells
            .filter((el) => el.scrollWidth > el.clientWidth)
            .map((el) => el.textContent),
          outside: Array.from(document.querySelectorAll('.dou-gantt__bar-side')).map(
            (el) => el.textContent,
          ),
          columns: Array.from(document.querySelectorAll('.dou-table col')).map((el) =>
            parseFloat(el.style.width),
          ),
        }
      },
      { size: newSize, family: newFamily },
    )
  }

  await open()
  const small = await layout()
  assert.ok(small.columns[0] > small.columns[1], 'wide W and narrow I columns')
  const large = await layout('calc(1rem + 4px)')
  assert.deepEqual(large.clipped, [])
  assert.match(large.numbers[0], /^1(\.\d+)?E\+10$/)
  assert.equal(large.numbers[7], large.numbers[0], 'formula result uses the same fit')
  assert.equal(large.numbers[5], '#')
  assert.equal(large.numbers[11], '#')
  assert.equal(large.outside.filter((title) => title === '生产环境上线验收测试').length, 2)
  assert.equal(large.outside.filter((title) => title === '发布').length, 2)
  assert.deepEqual(await layout('13px'), small)
  await open({ size: '18px', async: '' })
  assert.deepEqual(await layout(), large)

  const first = page.locator('.dou-sheet__cell').first()
  await first.click()
  assert.equal(
    await first.evaluate((el) => {
      const clipboardData = new DataTransfer()
      el.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true }))
      return clipboardData.getData('text/plain')
    }),
    '12345678901',
  )
  await page.keyboard.press('F2')
  assert.equal(await page.locator('textarea.dou-sheet__input').inputValue(), '12345678901')

  await open({ sample: '' })
  const { columns } = await layout()
  assert.equal(columns[0], 240, 'row 20 is sampled, capped at 240px')
  assert.equal(columns[1], small.columns[1], 'row 21 is not sampled')

  await open({ size: '18px', latin: '', family: 'Late, Arial, sans-serif' })
  const fallback = await layout()
  await page.evaluate(async () => {
    const face = new FontFace(
      'Late',
      'local("Courier New"), local("Menlo"), local("DejaVu Sans Mono")',
    )
    document.fonts.add(face)
    await face.load()
  })
  const late = await layout()
  assert.deepEqual(late.clipped, [])
  assert.equal(late.outside.length, fallback.outside.length + 2)
  assert.notDeepEqual(late.columns, fallback.columns)
  assert.deepEqual(await layout(null, 'Arial, sans-serif'), fallback)
  assert.deepEqual(await layout(null, 'Late'), late)
  const options = { size: '18px', cached: '', family: 'Arial, sans-serif' }
  await open(options)
  const original = await layout()
  const family = 'Cached, Arial, sans-serif'
  const switched = await layout(null, family)
  assert.deepEqual(await layout(null, options.family), original)
  await open({ ...options, family })
  assert.deepEqual(switched, await layout(), 'preloaded font with unchanged sample width')
  assert.equal(switched.outside.length, original.outside.length - 2)
  assert.notDeepEqual(switched.columns, original.columns)
  assert.deepEqual(switched.numbers, ['1AAAAAA'])

  await open({ size: '18px', details: '', family: 'system-ui' })
  await page.locator('#sheet[data-later]').waitFor()
  const exported = await page.locator('#sheet').evaluate((el) => ({ ...el.dataset }))
  assert.match(exported.later, /^1(\.\d+)?E\+10$/)
  assert.equal(exported.first, exported.later, 'synchronous export in parent onMounted')
  for (const col of [0, 1]) {
    const head = page.locator('.dou-sheet__col-head').nth(col)
    const rect = await head.boundingBox()
    await page.mouse.dblclick(rect.x + rect.width - 2, rect.y + rect.height / 2)
    const fitted = await layout()
    assert.equal(fitted.numbers[col], '12345678901', 'auto-fit honors conditional bold')
  }
  for (const col of [2, 3]) {
    await page.locator('.dou-sheet__cell').nth(col).click()
    await page.keyboard.press('F2')
    const editor = page.locator('textarea.dou-sheet__input.is-open')
    const firstBox = await editor.boundingBox()
    if (col === 3) {
      assert.ok(firstBox.height > 33)
      assert.equal(
        await page
          .locator('.dou-sheet__cell.is-active .dou-sheet__text')
          .evaluate((el) => getComputedStyle(el).opacity),
        '0',
      )
    }
    await layout('13px')
    await layout('18px')
    assert.deepEqual(
      await editor.boundingBox(),
      firstBox,
      'editor opens with its final font and wrap',
    )
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors, [])
  process.stdout.write('PASS Sheet, Gantt, Scheduler and Dashboard font changes\n')
} finally {
  await browser?.close()
  await server.close()
}
