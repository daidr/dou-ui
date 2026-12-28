import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const rowCount = (bar) =>
  bar.locator('button').evaluateAll((nodes) => new Set(nodes.map((el) => el.offsetTop)).size)

async function checkResults(editor, input) {
  const canvas = await editor.boundingBox()
  const panel = await editor.getByRole('search').boundingBox()
  assert.ok(
    panel.y >= canvas.y && panel.y + panel.height <= canvas.y + canvas.height,
    'find panel on canvas with comments',
  )
  for (const [id, key] of [
    ['0', null],
    ['1', 'Enter'],
    ['0', 'Shift+Enter'],
  ]) {
    if (key) await input.press(key)
    await editor.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const hit = await editor.locator('[data-node-id="' + id + '"]').boundingBox()
    assert.ok(
      hit.x >= canvas.x &&
        hit.x + hit.width <= canvas.x + canvas.width &&
        hit.y >= canvas.y &&
        hit.y + hit.height <= canvas.y + canvas.height,
      'result in view',
    )
    assert.ok(
      hit.y >= panel.y + panel.height ||
        hit.y + hit.height <= panel.y ||
        hit.x + hit.width <= panel.x ||
        hit.x >= panel.x + panel.width,
      'result clear of search',
    )
  }
}

async function swipe(page, strip) {
  const session = await page.context().newCDPSession(page)
  await strip.scrollIntoViewIfNeeded()
  const r = await strip.boundingBox()
  const move = (type, x) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === null ? [] : [{ x: r.x + x, y: r.y + r.height / 2 }],
    })
  await move('touchStart', r.width - 6)
  for (let i = 1; i <= 8; i++) await move('touchMove', r.width - 6 - (i * (r.width - 12)) / 8)
  await move('touchEnd', null)
  await session.detach()
}

async function settle(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
}

async function checkGroup(page) {
  const group = page.locator('#group')
  assert.equal(await group.locator('[data-node-id=a]').count(), 0)
  await group.focus()
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.nodeId), 'g')
  await page.keyboard.press('Tab')
  assert.ok(
    await group
      .locator('.dou-flow-controls button:enabled')
      .first()
      .evaluate((el) => el === document.activeElement),
    'Tab leaves the collapsed group',
  )
  await page.keyboard.press('Shift+Tab')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.nodeId), 'g')
}

async function checkPanels(page) {
  const board = page.locator('#dynamic')
  await board.focus()
  await page.keyboard.press('ControlOrMeta+f')
  const panel = board.getByRole('search')
  await panel.getByRole('textbox').fill('项目')
  const start = await panel.boundingBox()
  await page.evaluate(() => window.setReadOnly(false))
  const tools = board.locator('.dou-whiteboard-toolbar')
  await tools.waitFor()
  for (const height of [0, 68]) {
    if (height) await tools.evaluate((el, h) => (el.style.height = h + 'px'), height)
    await settle(page)
    const bar = await tools.boundingBox()
    const box = await panel.boundingBox()
    assert.ok(box.y >= bar.y + bar.height, 'find moves below the drawing tools')
    const hit = await board.locator('[data-node-id=note]').boundingBox()
    assert.ok(hit.y >= box.y + box.height, 'result clears the repositioned panel')
  }
  await page.evaluate(() => window.setReadOnly(true))
  await settle(page)
  assert.equal((await panel.boundingBox()).y, start.y)
}

async function checkPanelOrder(page) {
  const editor = page.locator('#ordered')
  await editor.focus()
  await page.keyboard.press('ControlOrMeta+f')
  const find = editor.getByRole('search')
  await find.waitFor()
  await settle(page)
  const initial = await find.boundingBox()
  const bar = await editor.locator('#panel-B').elementHandle()
  assert.ok(initial.y + initial.height <= (await bar.boundingBox()).y)
  await page.evaluate(() => window.swapPanels())
  await settle(page)
  assert.ok(await bar.evaluate((el) => el === document.getElementById('panel-B')))
  const moved = await bar.boundingBox()
  assert.ok((await find.boundingBox()).y >= moved.y + moved.height, 'find follows reordered panels')
  await page.evaluate(() => window.swapPanels())
  await settle(page)
  assert.equal((await find.boundingBox()).y, initial.y)
}

async function checkPan(page) {
  const editor = page.locator('#flow')
  await editor.evaluate((el) => {
    el.style.minWidth = '900px'
    el.style.minHeight = '400px'
  })
  await settle(page)
  await editor.focus()
  await page.keyboard.press('ControlOrMeta+f')
  await editor.getByRole('search').getByRole('textbox').fill('项目甲')
  await settle(page)
  const node = editor.locator('[data-node-id="0"]')
  assert.equal((await editor.boundingBox()).width, 900)
  const before = await node.boundingBox()
  await editor.dispatchEvent('wheel', { deltaY: 100, shiftKey: true })
  const moved = await node.boundingBox()
  assert.equal(moved.x, before.x - 100)
  await editor.evaluate((el) => (el.style.minWidth = '901px'))
  await settle(page)
  assert.equal((await editor.boundingBox()).width, 901)
  assert.deepEqual(
    await node.boundingBox(),
    moved,
    'resizing keeps a visible panned result in place',
  )
  await editor.evaluate((el) => (el.style.minWidth = '280px'))
  await settle(page)
  const narrowView = await editor.boundingBox()
  const visible = await node.boundingBox()
  assert.ok(
    visible.x >= narrowView.x && visible.x + visible.width <= narrowView.x + narrowView.width,
    'clipping the result restores it',
  )
}

async function checkSidebarRestore(page, sidebar, leaf) {
  await sidebar.evaluate((el) => (el.style.width = '1000px'))
  await settle(page)
  await page.evaluate(() => window.sidebarMap.fitView())
  await page.keyboard.press('Home')
  await page.keyboard.press('End')
  await page.keyboard.press('ControlOrMeta+0')
  const positions = () =>
    sidebar
      .getByRole('treeitem')
      .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().left))
  const original = await positions()
  await sidebar.evaluate((el) => (el.style.width = '140px'))
  await settle(page)
  const compact = await sidebar.boundingBox()
  const last = await leaf.boundingBox()
  assert.ok(last.x >= compact.x && last.x + last.width <= compact.x + compact.width)
  await sidebar.evaluate((el) => (el.style.width = '1000px'))
  await settle(page)
  assert.deepEqual(await positions(), original, 'reopening the sidebar restores the entire branch')
  assert.ok(await leaf.evaluate((el) => el === document.activeElement))
}

async function checkNarrowZoom(page) {
  const map = page.locator('#pan')
  const topic = map.getByRole('treeitem')
  const width = await topic.evaluate((el) => el.offsetWidth)
  await map.evaluate((el, w) => (el.style.width = w + 'px'), width + 10)
  await settle(page)
  await topic.focus()
  for (const [key, factor] of [
    ['0', 1],
    ['=', 1.25],
    ['0', 1],
  ]) {
    await page.keyboard.press('ControlOrMeta+' + key)
    const rect = await topic.boundingBox()
    const area = await map.boundingBox()
    assert.ok(Math.abs(rect.width - width * factor) < 1)
    assert.ok(Math.abs(rect.x + rect.width / 2 - area.x - area.width / 2) < 1)
    assert.ok(await topic.evaluate((el) => el === document.activeElement))
  }
}

async function checkDrag(page) {
  const editor = page.locator('#editable')
  await editor.scrollIntoViewIfNeeded()
  await editor.focus()
  await page.keyboard.press('ControlOrMeta+f')
  await editor.getByRole('search').getByRole('textbox').fill('项目')
  const bar = editor.locator('.dou-flow-toolbar')
  await bar.waitFor()
  await settle(page)
  const node = editor.locator('[data-node-id=hit]')
  const area = await editor.boundingBox()
  await page.mouse.move(area.x + 24, area.y + 300)
  await page.mouse.down()
  await page.mouse.move(area.x + 350, area.y + 300, { steps: 5 })
  await bar.waitFor({ state: 'detached' })
  const dragged = await node.boundingBox()
  assert.ok(dragged.x >= area.x + area.width - 1, 'drag puts the result off screen')
  await page.mouse.up()
  await bar.waitFor({ state: 'attached' })
  await settle(page)
  assert.deepEqual(
    await node.boundingBox(),
    dragged,
    'remounting the selection bar preserves the pan',
  )
}

async function checkAnimatedResize(page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const editor = page.locator('#animated')
  await editor.evaluate((el) => (el.style.minWidth = '1200px'))
  await editor.focus()
  await page.keyboard.press('ControlOrMeta+f')
  await settle(page)
  const sample = await editor.evaluate(async (el) => {
    const field = el.querySelector('input')
    const node = el.querySelector('[data-node-id=hit]')
    const center = () =>
      node.getBoundingClientRect().left - el.getBoundingClientRect().left + node.offsetWidth / 2
    const start = center()
    field.value = '项目'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    const deadline = performance.now() + 500
    while (center() <= start && performance.now() < deadline)
      await new Promise(requestAnimationFrame)
    const moving = center()
    el.style.minWidth = '400px'
    // Wait beyond both the original 240ms animation and a replacement.
    const end = performance.now() + 550
    while (performance.now() < end) await new Promise(requestAnimationFrame)
    return { start, moving, final: center(), width: el.clientWidth, nodeWidth: node.offsetWidth }
  })
  assert.ok(
    sample.moving > sample.start && sample.moving + sample.nodeWidth / 2 < sample.width,
    JSON.stringify(sample),
  )
  assert.ok(
    sample.final >= sample.nodeWidth / 2 && sample.final + sample.nodeWidth / 2 <= sample.width,
    JSON.stringify(sample),
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
}

async function checkShadow(page) {
  const state = await page.evaluate(async () => {
    const map = window.mountShadow()
    await new Promise(requestAnimationFrame)
    const focused = await map.focusNode('leaf')
    return { focused, id: document.activeElement.shadowRoot?.activeElement?.dataset.id }
  })
  assert.deepEqual(state, { focused: true, id: 'leaf' })
}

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
  // Reach controls through the same Tab sequence as a keyboard user.
  for (const id of ['flow', 'board']) {
    const editor = page.locator('#' + id)
    await editor.focus()
    const order = id === 'board' ? ['box', '0', '1'] : ['0', '1']
    for (const node of order) {
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(() => document.activeElement.dataset.nodeId), node)
    }
    await page.keyboard.press('Tab')
    assert.ok(
      await editor
        .locator('.dou-flow-controls button:enabled')
        .first()
        .evaluate((el) => el === document.activeElement),
    )
    for (const node of order.toReversed()) {
      await page.keyboard.press('Shift+Tab')
      assert.equal(await page.evaluate(() => document.activeElement.dataset.nodeId), node)
    }
    await page.keyboard.press('Shift+Tab')
    assert.ok(await editor.evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Escape')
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
    await checkResults(editor, input)
    assert.equal(
      await input.evaluate((el) => getComputedStyle(el).fontFamily),
      await editor.evaluate((el) => getComputedStyle(el).fontFamily),
    )
    await input.press('Escape')
    await editor.getByRole('search').waitFor({ state: 'hidden' })
    assert.ok(await editor.evaluate((el) => el === document.activeElement))
  }
  const keyboardMap = page.locator('#pan')
  const focusedTopic = keyboardMap.getByRole('treeitem')
  const percentText = keyboardMap.locator('.dou-mind-map__percent')
  const horizontal = await focusedTopic.evaluate((el) => {
    const scroll = (deltaY) =>
      el.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY,
          deltaX: 1,
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
        }),
      )
    for (let i = 0; i < 8; i++) scroll(-1)
    return scroll(0)
  })
  assert.ok(horizontal)
  assert.equal(await percentText.textContent(), '102%')
  await focusedTopic.focus()
  await page.keyboard.press('ControlOrMeta+0')
  await page.keyboard.press('ControlOrMeta+=')
  assert.equal(await percentText.textContent(), '125%')
  await page.keyboard.press('ControlOrMeta+0')
  await page.keyboard.press('ControlOrMeta+f')
  const field = keyboardMap.getByRole('textbox')
  assert.ok(await field.evaluate((el) => el === document.activeElement))
  assert.ok(
    await field.evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }),
      ),
    ),
  )
  await field.press('Escape')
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
  const leaf = sidebar.locator('[data-id=leaf]')
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('ControlOrMeta+=')
    const edge = await leaf.boundingBox()
    assert.ok(edge.x >= side.x && edge.x + edge.width <= side.x + side.width)
    assert.ok(await leaf.evaluate((el) => el === document.activeElement))
  }
  await checkSidebarRestore(page, sidebar, leaf)
  await sidebar.evaluate((el) => {
    el.style.width = '800px'
    el.style.setProperty('--sidebar-height', '140px')
  })
  await settle(page)
  await page.keyboard.press('Home')
  await page.keyboard.press('End')
  await page.keyboard.press('ControlOrMeta+0')
  for (let i = 0; i < 5; i++) await page.keyboard.press('ControlOrMeta+=')
  await sidebar.evaluate((el) => (el.style.width = '440px'))
  await settle(page)
  const resized = await sidebar.boundingBox()
  assert.equal(resized.height, 140)
  const focused = await leaf.boundingBox()
  assert.equal(await page.evaluate(() => window.sidebarMap.scale), 3)
  assert.ok(await leaf.evaluate((el) => el === document.activeElement))
  assert.ok(
    focused.x >= resized.x && focused.x + focused.width <= resized.x + resized.width,
    'keyboard zoom keeps the oversized leaf in view after narrowing',
  )
  await checkGroup(page)
  await checkPanels(page)
  await checkPanelOrder(page)
  await checkPan(page)
  await checkNarrowZoom(page)
  await checkDrag(page)
  await checkAnimatedResize(page)
  await checkShadow(page)
  const touch = await browser.newPage({
    hasTouch: true,
    reducedMotion: 'reduce',
    viewport: { width: 520, height: 900 },
  })
  await touch.goto(page.url())
  const touchBoard = touch.locator('#board')
  await touchBoard.evaluate((el) => {
    el.style.minWidth = '220px'
    el.style.minHeight = '340px'
  })
  await touchBoard.scrollIntoViewIfNeeded()
  await touchBoard.locator('[data-node-id="box"]').tap()
  const selectionBar = touchBoard.locator('.dou-flow-toolbar')
  const selectionStrip = selectionBar.locator('.dou-canvas-toolbar__scroll')
  await selectionBar.locator('.has-more-right').waitFor()
  const area = await touchBoard.boundingBox()
  const selection = await selectionBar.boundingBox()
  assert.ok(selection.x >= area.x && selection.x + selection.width <= area.x + area.width)
  assert.equal(await rowCount(selectionBar), 1)
  await swipe(touch, selectionStrip)
  await selectionBar.locator('.has-more-left:not(.has-more-right)').waitFor()
  const more = await selectionBar.locator('button').last().boundingBox()
  assert.ok(more.x + more.width <= selection.x + selection.width)
  await touchBoard.evaluate((el) => {
    el.style.minWidth = '375px'
    el.style.minHeight = ''
  })
  await touchBoard.focus()
  await touch.keyboard.press('Escape')
  await touch.keyboard.press('ControlOrMeta+f')
  const touchInput = touchBoard.getByRole('textbox').first()
  await touchInput.fill('项目')
  await checkResults(touchBoard, touchInput)
  const touchMap = touch.locator('#pan')
  await touchMap.scrollIntoViewIfNeeded()
  const title = touchMap.getByRole('treeitem')
  const beforePinch = await title.boundingBox()
  const cx = beforePinch.x + beforePinch.width / 2
  const cy = beforePinch.y + beforePinch.height / 2
  const session = await touch.context().newCDPSession(touch)
  const pinch = (type, distance, shift) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: distance
        ? [-1, 1].map((direction, id) => ({ id, x: cx + shift + direction * distance, y: cy }))
        : [],
    })
  // Both fingers start on a topic. Follow their midpoint as it moves.
  await pinch('touchStart', 42, 0)
  await pinch('touchMove', 63, 10)
  await pinch('touchMove', 84, 20)
  await pinch('touchEnd', 0, 0)
  await session.detach()
  const afterPinch = await title.boundingBox()
  assert.ok(Math.abs(afterPinch.width / beforePinch.width - 2) < 0.01)
  assert.ok(Math.abs(afterPinch.x + afterPinch.width / 2 - cx - 20) < 1)
  const touchStrip = touch.locator('#wrap .dou-canvas-toolbar__scroll')
  await touch.locator('#wrap').evaluate((el) => (el.style.width = '124px'))
  const scene = touch.locator('#wrap [role=tree]')
  // The toolbar may already overflow at 206px. Wait for ResizeObserver to
  // center the map at 124px before measuring the effect of a toolbar swipe.
  await settle(touch)
  const narrowMap = await touch.locator('#wrap').boundingBox()
  const rootTopic = await scene.getByRole('treeitem').boundingBox()
  assert.ok(Math.abs(rootTopic.x + rootTopic.width / 2 - narrowMap.x - narrowMap.width / 2) < 1)
  await touch.locator('#wrap .has-more-right').waitFor()
  const beforeSwipe = await scene.evaluate((el) => el.style.transform)
  await swipe(touch, touchStrip)
  await touch.locator('#wrap .has-more-left').waitFor()
  assert.equal(await scene.evaluate((el) => el.style.transform), beforeSwipe)
  process.stdout.write(
    'PASS Canvas toolbar scrolling, mind map zoom, search clearance, fitting and pan position\n',
  )
} finally {
  await browser?.close()
  await server.close()
}
