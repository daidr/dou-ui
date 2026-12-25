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
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/ellipsis-layout.html`, {
    timeout: 90000,
  })
  await page.locator('#fonts').waitFor()
  const settle = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
    })
  const fonts = page.locator('#fonts')
  const toggle = fonts.getByRole('button')
  const tip = fonts.locator('.dou-ellipsis').last()
  async function checkFont(truncated) {
    await settle()
    assert.equal(await tip.locator('.dou-ellipsis__text').evaluate((el) => el.clientHeight), 52)
    assert.equal(await fonts.locator('.is-truncated').count(), truncated ? 2 : 0)
    assert.equal(await toggle.count(), Number(truncated))
  }
  await checkFont(false)
  await page.evaluate(async () => {
    const source = 'local(Consolas), local(Menlo), local("DejaVu Sans Mono"), local("Courier New")'
    const font = new FontFace('Late', source)
    document.fonts.add(font)
    await font.load()
    // Allow for platforms with wider monospace fallbacks than Consolas.
    document.fonts.add(await new FontFace('Narrow', source, { sizeAdjust: '90%' }).load())
    const subset = new FontFace('Cyrillic', source, {
      unicodeRange: 'U+0400-04FF',
      // Keep the second word narrow enough even with a wider monospace fallback.
      sizeAdjust: '90%',
    })
    document.fonts.add(await subset.load())
    await document.fonts.ready
  })
  await checkFont(true)
  // A new instance mounted with the loaded font must agree with the existing one.
  await page.locator('#mount').click()
  await settle()
  assert.equal(await page.locator('#early .is-truncated').count(), 1)
  // The Cyrillic subset misses Latin samples. Conversely, the bold label
  // wraps differently from its plain text. Only change the ancestor font.
  for (const selector of ['#subset', '#styled']) {
    const example = page.locator(selector)
    for (const cut of [false, true, false, true, false]) {
      await example.evaluate(
        (el, fallback) => (el.style.fontFamily = fallback ? 'Arial, sans-serif' : ''),
        cut,
      )
      await settle()
      const body = example.locator('.dou-ellipsis__text').last()
      assert.deepEqual(await body.evaluate((el) => [el.clientHeight, el.scrollHeight]), [
        52,
        cut ? 78 : 52,
      ])
      assert.equal(await example.locator('.is-truncated').count(), cut ? 2 : 0)
      assert.equal(await example.getByRole('button').count(), Number(cut))
      assert.equal(
        await example.locator('.dou-ellipsis').last().getAttribute('tabindex'),
        cut ? '0' : null,
      )
    }
  }
  await toggle.press('Enter')
  await settle()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.ok(await toggle.evaluate((el) => el === document.activeElement))
  // Measuring the hypothetical collapsed state must not scroll an expanded article.
  await fonts.evaluate((el) => {
    el.lastElementChild.style.display = 'none'
    el.style.cssText = 'height:52px;overflow:auto;overflow-anchor:none'
    el.scrollTop = el.scrollHeight
  })
  const scroll = await fonts.evaluate((el) => el.scrollTop)
  assert.ok(scroll > 0)
  await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')))
  await settle()
  assert.equal(await fonts.evaluate((el) => el.scrollTop), scroll)
  await fonts.evaluate((el) => {
    el.style.cssText = ''
    el.lastElementChild.style.display = ''
  })
  await page.keyboard.press('Enter')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  // Hiding the second label also cleared its truncation and tabindex.
  // Wait for the restored layout before testing keyboard navigation.
  await checkFont(true)
  await page.keyboard.press('Tab')
  assert.ok(await tip.evaluate((el) => document.activeElement === el))
  const popup = page.getByRole('tooltip')
  await popup.waitFor({ timeout: 2000 })
  assert.equal(await popup.textContent(), 'i'.repeat(38))
  await fonts.evaluate((el) => (el.style.fontFamily = 'Arial, sans-serif'))
  await checkFont(false)
  await popup.waitFor({ state: 'hidden', timeout: 2000 })
  await fonts.evaluate((el) => (el.style.fontFamily = ''))
  await checkFont(true)

  assert.equal(await page.locator('#direct button').count(), 0)
  const resized = page.locator('#resize')
  await resized.getByRole('button').press('Enter')
  await resized.evaluate((el) => (el.style.width = '135px'))
  await settle()
  assert.equal(await resized.locator('.is-truncated').count(), 0)
  assert.equal(await resized.getByRole('button').getAttribute('aria-expanded'), 'true')
  await resized.getByRole('button').press('Enter')
  for (const width of [135, 80, 135, 80, 135]) {
    await page.locator('#resize').evaluate((el, w) => (el.style.width = `${w}px`), width)
    await settle()
    assert.equal(await page.locator('#resize button').count(), Number(width === 80))
  }
  const code = page.locator('#code .dou-text')
  assert.ok(
    await code.evaluate(
      (el) => el.clientHeight === 44 && el.scrollHeight > 44 && el.scrollWidth === el.clientWidth,
    ),
  )
  assert.deepEqual(errors, [])
  process.stdout.write('PASS Ellipsis font changes, toggle sizing and Text line clamp\n')
} finally {
  await browser?.close()
  await server.close()
}
