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
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/mindmap.html`, {
    timeout: 90000,
  })
  const frames = await page.locator('#wrap .dou-mind-map__footer').evaluate(async (footer) => {
    const samples = []
    for (let i = 0; i < 12; i++) {
      await new Promise(requestAnimationFrame)
      samples.push([footer.offsetHeight, footer.textContent])
    }
    return samples.slice(-8)
  })
  assert.deepEqual(frames, Array(8).fill(frames[0]), 'toolbar height and percentage must settle')
  const narrow = page.locator('#wrap')
  const buttons = narrow.locator('.dou-mind-map__controls button')
  const rowCount = () =>
    buttons.evaluateAll((nodes) => new Set(nodes.map((el) => el.offsetTop)).size)
  assert.equal(await rowCount(), 1, 'large text must not wrap the toolbar')
  const strip = narrow.locator('.dou-mind-map__scroll')
  await narrow.evaluate((el) => (el.style.width = '124px'))
  await narrow.locator('.has-more-right').waitFor()
  assert.equal(await rowCount(), 1)
  const first = buttons.first()
  const last = buttons.last()
  await first.focus()
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press(key)
      const focused = narrow.locator('button:focus')
      const box = await focused.boundingBox()
      const view = await strip.boundingBox()
      assert.ok(box.x >= view.x && box.x + box.width <= view.x + view.width)
    }
    const end = key === 'Tab'
    assert.ok(await (end ? last : first).evaluate((el) => el === document.activeElement))
    await narrow
      .locator(end ? '.has-more-left:not(.has-more-right)' : '.has-more-right:not(.has-more-left)')
      .waitFor()
  }
  // A mouse click near a faded edge must not move the button before pointerup.
  const zoom = narrow.getByRole('button', { name: '放大' })
  await strip.evaluate(
    (el) => (el.scrollLeft = el.querySelector('[aria-label="放大"]').offsetLeft - 10),
  )
  const button = await zoom.boundingBox()
  const percent = narrow.locator('.dou-mind-map__percent')
  const original = await percent.textContent()
  await page.mouse.click(button.x + 5, button.y + button.height / 2)
  assert.notEqual(await percent.textContent(), original, 'edge button should handle the click')
  await narrow.evaluate((el) => (el.style.width = '375px'))
  await narrow.locator('.has-more-left, .has-more-right').waitFor({ state: 'detached' })
  assert.equal(
    await strip.evaluate((el) => el.scrollWidth),
    await strip.evaluate((el) => el.clientWidth),
  )

  for (const id of ['pan', 'short']) {
    const map = page.locator(`#${id}`)
    await map.getByRole('button', { name: '搜索主题' }).click()
    const input = map.getByRole('textbox')
    await input.fill('项目')
    const [queryFont, hintFont] = await input.evaluate((el) => [
      getComputedStyle(el).fontFamily,
      getComputedStyle(el, '::placeholder').fontFamily,
    ])
    assert.equal(queryFont, hintFont, 'topic searches use the same font as the placeholder')
    const result = map.locator('.is-current')
    await result.waitFor()
    if (id === 'short') {
      const panel = await map.getByRole('search').boundingBox()
      const footer = await map.locator('.dou-mind-map__footer').boundingBox()
      const box = await result.boundingBox()
      assert.ok(box.height >= 30, `located topic shrank to ${box.height}px`)
      assert.ok(box.y >= panel.y + panel.height && box.y + box.height <= footer.y)
    } else {
      const canvas = await map.boundingBox()
      const box = await result.boundingBox()
      const x = canvas.x + 320
      const y = canvas.y + 200
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + Math.round(canvas.x + 4 - box.x), y)
      await page.mouse.up()
      await input.focus()
      assert.ok(Math.abs((await result.boundingBox()).x - canvas.x - 4) < 1)
    }
    const before = await result.boundingBox()
    await input.press('Escape')
    await map.getByRole('search').waitFor({ state: 'hidden' })
    assert.deepEqual(await result.boundingBox(), before, 'closing search preserves the view')
  }
  const short = page.locator('#short')
  const search = short.getByRole('button', { name: '搜索主题' })
  const input = short.getByRole('textbox')
  const topic = short.locator('.is-current')
  await search.click()
  const panel = await short.getByRole('search').boundingBox()
  const footer = await short.locator('.dou-mind-map__footer').boundingBox()
  await short.getByRole('button', { name: '适应窗口' }).click()
  const fitted = await topic.boundingBox()
  assert.ok(fitted.height >= 30, `fitted topic shrank to ${fitted.height}px`)
  assert.ok(fitted.y >= panel.y + panel.height && fitted.y + fitted.height <= footer.y)

  // Locate again, then deliberately leave only part of the title above the controls.
  await input.fill('项目计')
  for (let i = 0; i < 3; i++) await short.getByRole('button', { name: '放大' }).click()
  const canvas = await short.boundingBox()
  await page.mouse.move(canvas.x + 320, canvas.y + 90)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 320, canvas.y + 115)
  await page.mouse.up()
  await input.focus()
  const panned = await topic.boundingBox()
  assert.ok(footer.y - panned.y > 20 && footer.y - panned.y < panned.height / 2)
  await input.press('Escape')
  await short.getByRole('search').waitFor({ state: 'hidden' })
  // Include the ResizeObserver notification after the panel is removed.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.deepEqual(await topic.boundingBox(), panned, 'closing search preserves partial titles')
  process.stdout.write(
    'PASS Mind map toolbar scrolling, search clearance, fitting and pan position\n',
  )
} finally {
  await browser?.close()
  await server.close()
}
