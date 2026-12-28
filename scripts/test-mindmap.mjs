import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const rowCount = (bar) =>
  bar.locator('button').evaluateAll((nodes) => new Set(nodes.map((el) => el.offsetTop)).size)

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
  const toolbar = narrow.getByRole('toolbar')
  assert.equal(await rowCount(toolbar), 1, 'large text must not wrap the toolbar')
  const strip = toolbar.locator('.dou-canvas-toolbar__scroll')
  await narrow.evaluate((el) => (el.style.width = '124px'))
  const bars = [
    toolbar,
    page.locator('#flow .dou-flow-controls'),
    page.locator('#board .dou-flow-controls'),
    page.locator('#board .dou-whiteboard-toolbar'),
  ]
  for (const bar of bars) {
    await bar.locator('.has-more-right').waitFor()
    assert.equal(await rowCount(bar), 1)
    const view = await bar.locator('.dou-canvas-toolbar__scroll').boundingBox()
    assert.ok(view.width <= 100, 'toolbar stays inside the canvas margins')
    const buttons = bar.locator('button:enabled')
    const count = await buttons.count()
    await buttons.first().focus()
    for (const key of ['Tab', 'Shift+Tab']) {
      const forward = key === 'Tab'
      for (let i = 1; i < count; i++) {
        await page.keyboard.press(key)
        const focused = buttons.nth(forward ? i : count - 1 - i)
        assert.ok(await focused.evaluate((el) => el === document.activeElement))
        const box = await focused.boundingBox()
        assert.ok(box.x >= view.x && box.x + box.width <= view.x + view.width)
      }
      if (forward) await bar.locator('.has-more-left:not(.has-more-right)').waitFor()
    }
  }
  // A tool shortcut scrolls the whiteboard row even when focus stays on the canvas.
  const board = page.locator('#board')
  await board.focus()
  await page.keyboard.press('x')
  const selected = board.getByRole('button', { name: '橡皮', pressed: true })
  const tool = await selected.boundingBox()
  const bar = await board.locator('.dou-whiteboard-toolbar').boundingBox()
  assert.ok(tool.x >= bar.x && tool.x + tool.width <= bar.x + bar.width)
  assert.ok(await board.evaluate((el) => el === document.activeElement))
  // Both clicks must hit the same tool, even inside the trailing fade.
  await board.evaluate((el) => (el.style.minWidth = '180px'))
  await board.scrollIntoViewIfNeeded()
  await page.keyboard.press('v')
  const ellipse = board.getByRole('button', { name: '椭圆' })
  const rect = await ellipse.boundingBox()
  assert.equal((await board.boundingBox()).width, 180)
  await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2, { delay: 40 })
  assert.ok(
    await ellipse.evaluate((el) => el.classList.contains('is-locked')),
    'double click should lock the ellipse',
  )
  await narrow.scrollIntoViewIfNeeded()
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
  await percent.press('Enter')
  assert.equal(await percent.textContent(), '100%')
  await narrow.evaluate((el) => (el.style.width = '375px'))
  await narrow.locator('.has-more-left, .has-more-right').waitFor({ state: 'detached' })
  assert.equal(
    await strip.evaluate((el) => el.scrollWidth),
    await strip.evaluate((el) => el.clientWidth),
  )

  for (const id of ['flow', 'board']) {
    const editor = page.locator('#' + id)
    await editor.evaluate((el) => (el.style.minWidth = '375px'))
    await editor.focus()
    await page.keyboard.press('ControlOrMeta+f')
    const input = editor.getByRole('textbox').first()
    await input.fill('项目')
    assert.equal(
      await input.evaluate((el) => getComputedStyle(el).fontFamily),
      await editor.evaluate((el) => getComputedStyle(el).fontFamily),
    )
    await input.press('Escape')
    await editor.getByRole('search').waitFor({ state: 'hidden' })
    assert.ok(await editor.evaluate((el) => el === document.activeElement))
  }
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
  const sidebar = page.locator('#sidebar')
  assert.equal(await page.evaluate(() => window.sidebarMap.focusNode('leaf')), false)
  await page.evaluate(() => window.sidebarMap.search('返程车次'))
  await sidebar.evaluate((el) => (el.style.display = 'block'))
  await page.waitForFunction(() => window.sidebarMap.scale < 0.1)
  await sidebar.evaluate((el) => (el.style.width = '375px'))
  await page.waitForFunction(() => window.sidebarMap.scale === 1)
  const result = await sidebar.locator('.is-current').boundingBox()
  const side = await sidebar.boundingBox()
  assert.ok(result.x >= side.x && result.x + result.width <= side.x + side.width)
  assert.equal(await page.evaluate(() => window.sidebarMap.focusNode('leaf')), true)
  assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'leaf')
  process.stdout.write(
    'PASS Canvas toolbar scrolling, mind map zoom, search clearance, fitting and pan position\n',
  )
} finally {
  await browser?.close()
  await server.close()
}
