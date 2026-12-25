// Run after `bun run gen`: node scripts/test-draft.mjs
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../', import.meta.url))
const server = await createServer({
  configFile: `${root}playground/vite.config.ts`,
  root: `${root}test/browser`,
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
})
let browser
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/draft.html`
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  for (const fallback of [true, false]) {
    const page = await browser.newPage({
      viewport: { width: 860, height: 860 },
      hasTouch: !fallback,
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    if (fallback) {
      await page.addInitScript(() => {
        const supports = CSS.supports.bind(CSS)
        CSS.supports = (...args) => args[0] !== 'field-sizing' && supports(...args)
      })
    }
    const open = async (query) => {
      await page.goto(url + query, { timeout: 120000 })
      await page.locator('input[maxlength]').first().waitFor()
      if (fallback)
        await page.addStyleTag({
          content: `textarea { field-sizing: fixed !important; }
            .dou-chat-input__native, .dou-textarea__native { max-height: none !important; }`,
        })
    }
    const settled = () =>
      page.evaluate(async () => {
        await document.fonts.ready
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
      })
    const width = async (px) => {
      await page.locator('main').evaluate((el, w) => (el.style.width = `${w}px`), px)
      await settled()
    }
    const fields = page.locator('textarea:not([maxlength])')
    const heights = () =>
      fields.evaluateAll((els) => els.map((el) => [el.clientHeight, el.scrollHeight]))
    await open('?metrics')
    await page.setViewportSize({ width: 376, height: 480 })
    await width(328)
    assert.deepEqual(await heights(), [[74, 74]])
    const changeMetric = async (key, value) => {
      await page
        .locator('.dou-textarea')
        .evaluate((el, [name, next]) => el.style.setProperty(name, next), [key, value])
      await settled()
    }
    await changeMetric('--dou-textarea-line-height', '32px')
    if (process.env.SHOT)
      await page.screenshot({ path: `${process.env.SHOT}-metrics-${fallback}.png`, fullPage: true })
    assert.deepEqual(await heights(), [[104, 104]])
    await changeMetric('--dou-textarea-padding-y', '10px')
    assert.deepEqual(await heights(), [[116, 116]])
    await changeMetric('--dou-textarea-line-height', '22px')
    assert.deepEqual(await heights(), [[86, 86]])
    await changeMetric('--dou-textarea-padding-y', '4px')
    assert.deepEqual(await heights(), [[74, 74]])
    const prefilled = page.locator('input')
    assert.deepEqual(await prefilled.evaluateAll((els) => els.map((el) => el.value)), [
      'a@b',
      'a@b,c@d',
      'https://a.b',
    ])
    for (const el of await prefilled.all()) {
      const [actual, expected] = await el.evaluate((node) => [
        node.parentElement.querySelector('.dou-input__count').textContent.trim(),
        `${node.value.length} / ${node.maxLength}`,
      ])
      assert.equal(actual, expected)
    }
    await page.setViewportSize({ width: 860, height: 860 })
    await open('')
    const limited = page.locator('[maxlength]')
    for (const el of await limited.all()) {
      await el.focus()
      await page.keyboard.insertText('😀😀')
      await page.keyboard.press('a')
      assert.equal(await el.inputValue(), '😀😀')
      assert.equal(
        await el.evaluate((node) =>
          node.parentElement.querySelector('[class$="__count"]').textContent.trim(),
        ),
        '4 / 4',
      )
    }
    await page.locator('.dou-chat-message__toolbar button').first().click()
    await page.locator('.dou-editable__view').click()
    await page
      .locator('.dou-editable__field')
      .evaluate((el) => el.setSelectionRange(4, 9, 'backward'))
    await settled()
    const wide = await heights()
    assert.equal(wide.length, 4)
    await width(328)
    const narrow = await heights()
    process.stdout.write(
      `${fallback ? 'fallback' : 'native'}: ${JSON.stringify(wide)} -> ${JSON.stringify(narrow)}\n`,
    )
    if (process.env.SHOT) {
      await page.setViewportSize({ width: 376, height: 830 })
      await settled()
      await page.screenshot({ path: `${process.env.SHOT}-${fallback}.png`, fullPage: true })
      await page.setViewportSize({ width: 860, height: 860 })
    }
    for (const [index, [visible, content]] of narrow.entries()) {
      assert.ok(
        visible > wide[index][0] && visible >= content,
        `field ${index}: ${visible}/${content}`,
      )
    }
    await width(760)
    assert.deepEqual(await heights(), wide)
    assert.deepEqual(
      await page.evaluate(() => {
        const el = document.activeElement
        return [el.selectionStart, el.selectionEnd, el.selectionDirection]
      }),
      [4, 9, 'backward'],
    )

    await width(358)
    await page.evaluate(() => {
      document.body.dataset.douTheme = 'dark'
      document.body.style.setProperty('--dou-font-size-md', '19px')
      document.querySelector('main').style.zoom = '2'
    })
    await settled()
    const zoomed = await heights()
    if (process.env.SHOT)
      await page.screenshot({ path: `${process.env.SHOT}-zoom-${fallback}.png`, fullPage: true })
    // Zoomed Chromium can round scrollHeight one CSS pixel above the line box.
    for (const [visible, content] of zoomed)
      assert.ok(visible + 1 >= content, `zoomed: ${JSON.stringify(zoomed)}`)
    await page.evaluate(() => {
      document.querySelector('main').style.zoom = ''
      document.body.style.setProperty('--dou-font-size-md', '16px')
      document.body.style.fontFamily = 'DraftLate, sans-serif'
    })
    // Keep the same editor and its focus while updating all four models.
    const write = async (text) => {
      await fields.evaluateAll((els, value) => {
        for (const el of els) {
          el.value = value
          el.dispatchEvent(new InputEvent('input', { bubbles: true }))
        }
      }, text)
      await settled()
    }
    await write('i'.repeat(65))
    const early = await heights()
    await page.evaluate(async () => {
      const face = new FontFace(
        'DraftLate',
        'local("Courier New"),local("DejaVu Sans Mono"),local("Menlo")',
      )
      document.fonts.add(face)
      await face.load()
    })
    await settled()
    const late = await heights()
    for (const [i, [visible, content]] of late.entries()) {
      assert.ok(visible > early[i][0] && visible >= content, `font: ${i} ${visible}/${content}`)
    }
    await page.evaluate(() => (document.body.style.fontFamily = 'sans-serif'))
    await settled()
    assert.deepEqual(await heights(), early)
    await page.evaluate(() => (document.body.style.fontFamily = 'DraftLate, sans-serif'))
    await settled()
    assert.deepEqual(await heights(), late)

    const autosize = page.locator('.dou-textarea.is-autosize')
    await autosize.evaluate((el) => (el.style.display = 'none'))
    await settled()
    await width(760)
    await autosize.evaluate((el) => (el.style.display = ''))
    await settled()
    assert.deepEqual((await heights())[3], early[3])
    await width(358)

    // Load first, then switch only Cyrillic і (not Latin i). The inherited
    // sample keeps its width and there is no further loadingdone event.
    await page.evaluate(async () => {
      const face = new FontFace(
        'DraftCached',
        'local("Courier New"),local("DejaVu Sans Mono"),local("Menlo")',
        { unicodeRange: 'U+0456' },
      )
      document.fonts.add(await face.load())
      document.body.style.fontFamily = 'Arial, sans-serif'
    })
    await write('\u0456'.repeat(65))
    const original = await heights()
    await page.evaluate(() => (document.body.style.fontFamily = 'DraftCached, Arial, sans-serif'))
    await settled()
    const cached = await heights()
    for (const [i, [visible, content]] of cached.entries()) {
      assert.ok(
        visible > original[i][0] && visible >= content,
        `cached: ${i} ${visible}/${content}`,
      )
    }
    await page.evaluate(() => (document.body.style.fontFamily = 'Arial, sans-serif'))
    await settled()
    assert.deepEqual(await heights(), original)

    // A media query can switch an already cached subset face without
    // changing any DOM attribute, container width or sample size.
    const rule = await page.addStyleTag({
      content:
        '@media (max-width: 700px) { body { font-family: DraftCached, Arial, sans-serif !important } }',
    })
    await page.setViewportSize({ width: 640, height: 860 })
    await settled()
    assert.deepEqual(await heights(), cached)
    if (process.env.SHOT && fallback)
      await page.screenshot({ path: `${process.env.SHOT}-media.png`, fullPage: true })
    await page.setViewportSize({ width: 860, height: 860 })
    await settled()
    assert.deepEqual(await heights(), original)
    await rule.evaluate((el) => el.remove())

    // The editor ref survives a move and a detached frame. Both times a
    // font switch on the new ancestor must still reach the same field.
    await autosize.evaluate((el) => {
      const host = document.createElement('div')
      el.before(host)
      host.append(el)
    })
    await settled()
    await autosize.evaluate(
      (el) => (el.parentElement.style.fontFamily = 'DraftCached, Arial, sans-serif'),
    )
    await settled()
    assert.deepEqual((await heights())[3], cached[3])
    await autosize.evaluate(async (el) => {
      const host = el.parentElement
      el.remove()
      await new Promise(requestAnimationFrame)
      host.append(el)
    })
    await settled()
    await autosize.evaluate((el) => (el.parentElement.style.fontFamily = ''))
    await settled()
    assert.deepEqual(await heights(), original)

    await write('第一行\n'.repeat(14) + '末行')
    const capped = await fields.evaluateAll((els) =>
      els.map((el) => {
        el.scrollTop = el.scrollHeight
        return [el.clientHeight, el.scrollTop > 0, getComputedStyle(el).overflowY]
      }),
    )
    assert.deepEqual(capped[0], [8 * 22, true, 'auto'])
    assert.equal(capped[1][1], false)
    assert.deepEqual(capped[2], [240, true, 'auto'])
    assert.deepEqual(capped[3], [4 * 22 + 8, true, 'auto'])
    await write('回到一行')
    for (const [visible, content] of await heights()) assert.ok(visible >= content && visible < 40)

    const cdp = await page.context().newCDPSession(page)
    const compose = (text) =>
      cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      })
    for (const selector of ['.dou-editable__field', '.dou-chat-input__native']) {
      const el = page.locator(selector)
      await el.selectText()
      const preedit = 'zhongwen'.repeat(6)
      await compose(preedit)
      await width(328)
      assert.equal(await el.inputValue(), preedit)
      assert.ok(
        await el.evaluate(
          (node) => node === document.activeElement && node.clientHeight >= node.scrollHeight,
        ),
      )
      await width(760)
      await cdp.send('Input.insertText', { text: '中文' })
      assert.equal(await el.inputValue(), '中文')
    }
    await page.context().grantPermissions(['clipboard-write'])
    for (const el of await limited.all()) {
      const count = () =>
        el.evaluate((node) =>
          node.parentElement.querySelector('[class$="__count"]').textContent.trim(),
        )
      await el.fill('')
      await compose('zhong')
      assert.equal(await count(), '0 / 4')
      await cdp.send('Input.insertText', { text: '中' })
      assert.equal(await count(), '1 / 4')
      await page.evaluate(() => navigator.clipboard.writeText('😀文超出'))
      await page.keyboard.press('ControlOrMeta+v')
      assert.equal(await el.inputValue(), '中😀文')
      assert.equal(await count(), '4 / 4')
    }
    if (fallback) await checkMigration(page, new URL('font-host.html', url).href, settled)
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser?.close()
  await server.close()
}

function graphWidth(context) {
  return context.locator('.dou-node-graph__node').evaluate((el) => el.offsetWidth)
}
function compact(context) {
  return context.locator('.dou-steps.is-compact').count()
}

async function checkMigration(page, url, settled) {
  await page.addInitScript(() => {
    window.subscriptions = new Set()
    // ResizeObserver loop errors are window events, not Playwright pageerrors.
    window.resizeErrors = []
    window.addEventListener('error', (event) => {
      if (event.message?.includes('ResizeObserver')) window.resizeErrors.push(event.message)
    })
    for (const method of ['addEventListener', 'removeEventListener']) {
      const original = document.fonts[method].bind(document.fonts)
      document.fonts[method] = (type, fn, ...args) => {
        if (type === 'loadingdone') {
          if (method === 'addEventListener') window.subscriptions.add(fn)
          else window.subscriptions.delete(fn)
        }
        return original(type, fn, ...args)
      }
    }
  })
  await page.goto(url, { timeout: 90000 })
  const counts = () =>
    page.evaluate(() => [window.subscriptions.size, frames[0].subscriptions.size])
  const resizeErrors = () =>
    page.evaluate(() => [...window.resizeErrors, ...frames[0].resizeErrors])
  const move = page.locator('#move')
  const field = page.locator('textarea')
  await move.waitFor()
  await settled()
  assert.deepEqual(await counts(), [1, 0])
  const originalWidth = await page.locator('main p').textContent()
  const originalHeight = await field.evaluate((el) => el.clientHeight)
  const nodeWidth = await graphWidth(page)
  assert.equal(await compact(page), 1)
  await move.click()
  await settled()
  assert.deepEqual(await counts(), [0, 1])
  const frame = page.frameLocator('iframe')
  assert.equal(await compact(frame), 1)
  assert.equal(await graphWidth(frame), nodeWidth)
  if (process.env.SHOT)
    await frame.locator('main').screenshot({ path: `${process.env.SHOT}-initial.png` })
  await frame.locator('main').evaluate(async (el) => {
    const doc = el.ownerDocument
    const face = new doc.defaultView.FontFace(
      'FrameLate',
      'local("Courier New"),local("Menlo"),local("DejaVu Sans Mono")',
    )
    el.style.fontFamily = 'FrameLate,Arial,sans-serif'
    doc.fonts.add(face)
    await face.load()
    await doc.fonts.ready
  })
  await settled()
  assert.notEqual(await frame.locator('main p').textContent(), originalWidth)
  assert.equal(await frame.locator('.is-truncated').count(), 1)
  // The second title is hidden while compact, and the node already has a
  // fixed width. Only the target document's font event can refresh both.
  assert.equal(await compact(frame), 0)
  assert.ok((await graphWidth(frame)) > nodeWidth)
  const [height, content] = await frame
    .locator('textarea')
    .evaluate((el) => [el.clientHeight, el.scrollHeight])
  assert.ok(height > originalHeight && height >= content)
  if (process.env.SHOT)
    await frame.locator('main').screenshot({ path: `${process.env.SHOT}-frame.png` })
  await move.click()
  await settled()
  if (process.env.SHOT)
    await page.locator('main').screenshot({ path: `${process.env.SHOT}-returned.png` })
  assert.deepEqual(await counts(), [1, 0])
  assert.equal(await field.evaluate((el) => el.clientHeight), originalHeight)
  assert.equal(await page.locator('main p').textContent(), originalWidth)
  assert.equal(await page.locator('.is-truncated').count(), 0)
  assert.equal(await compact(page), 1)
  assert.equal(await graphWidth(page), nodeWidth)
  const reads = await field.evaluate(async (el) => {
    let count = 0
    const read = window.getComputedStyle
    window.getComputedStyle = (node, ...args) => {
      if (node === el) count++
      return read(node, ...args)
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
    window.getComputedStyle = read
    return count
  })
  assert.equal(reads, 1)

  // An inert template owns a windowless document. Once restored, an inline
  // measure host must still observe subset changes that miss its sample.
  await page.locator('main').evaluate(async (el) => {
    const face = new FontFace(
      'InlineCached',
      'local("Courier New"),local("Menlo"),local("DejaVu Sans Mono")',
      { unicodeRange: 'U+0456' },
    )
    document.fonts.add(await face.load())
    const parent = el.parentElement
    const template = document.createElement('template')
    template.content.append(el)
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    parent.append(el)
  })
  await settled()
  assert.deepEqual(await counts(), [1, 0])
  assert.equal(await page.locator('main p').textContent(), originalWidth)
  await page
    .locator('main p')
    .evaluate((el) => (el.style.fontFamily = 'InlineCached, Arial, sans-serif'))
  await settled()
  assert.notEqual(await page.locator('main p').textContent(), originalWidth)

  // Preserve a multi-line height even during the very first frame of a move.
  const timeline = await field.evaluate(async (el) => {
    el.closest('main').style.fontFamily = ''
    el.value = 'i'.repeat(200)
    el.dispatchEvent(new InputEvent('input', { bubbles: true }))
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    const sizes = [el.clientHeight]
    document.querySelector('#move').click()
    for (let i = 0; i < 4; i++) {
      await new Promise(requestAnimationFrame)
      sizes.push(el.clientHeight)
    }
    return sizes
  })
  assert.ok(
    timeline[0] > originalHeight && timeline.every((size) => size === timeline[0]),
    JSON.stringify(timeline),
  )
  await page.locator('#stop').click()
  await settled()
  assert.deepEqual(await counts(), [0, 0])

  // Create the measure host off-screen in the parent, then insert it
  // directly into the existing frame. The parent receives no childList event.
  await page.evaluate(async () => {
    const target = frames[0]
    const face = new target.FontFace(
      'Subset',
      'local("Courier New"),local("Menlo"),local("DejaVu Sans Mono")',
      { unicodeRange: 'U+0456' },
    )
    target.document.fonts.add(await face.load())
    window.startDetached(document, target.document)
  })
  await settled()
  assert.deepEqual(await counts(), [0, 1])
  const width = () => page.evaluate(() => window.detached.width())
  const narrow = await width()
  assert.ok(narrow > 0)
  await page.evaluate(() => (window.detached.main.style.fontFamily = 'Subset, Arial, sans-serif'))
  await settled()
  const wide = await width()
  assert.ok(wide > narrow)

  // The shadow host supplies the font. Removing main reports a childList
  // change on the ShadowRoot itself, not on that host or the document.
  await page.evaluate(() => {
    const { main } = window.detached
    const doc = main.ownerDocument
    const shell = doc.body.appendChild(doc.createElement('section'))
    shell.style.font = '16px Arial, sans-serif'
    main.style.fontFamily = ''
    shell.attachShadow({ mode: 'open' }).append(main)
  })
  await settled()
  assert.equal(await width(), narrow)
  await page.evaluate(
    () => (window.detached.main.getRootNode().host.style.fontFamily = 'Subset, Arial, sans-serif'),
  )
  await settled()
  assert.equal(await width(), wide)
  await page.evaluate(() => document.body.append(window.detached.main))
  await settled()
  assert.deepEqual(await counts(), [1, 0])
  assert.equal(await width(), narrow)
  await page.evaluate(() => window.detached.stop())
  assert.deepEqual(await counts(), [0, 0])
  assert.deepEqual(await resizeErrors(), [])

  // A navigation keeps the iframe's WindowProxy, but replaces its document
  // and invalidates observers created in the previous browsing context.
  for (let i = 0; i < 3; i++) {
    const initial = await page.evaluate(async (index) => {
      const iframe = document.querySelector('iframe')
      await new Promise((resolve) => {
        iframe.addEventListener('load', resolve, { once: true })
        iframe.srcdoc = '<p>' + index + '</p>'
      })
      window.startDetached(iframe.contentDocument, document)
      return [window.subscriptions.size, frames[0].subscriptions.size]
    }, i)
    assert.deepEqual(initial, [0, 1])
    await settled()
    assert.deepEqual(await counts(), [1, 0], 'font subscription after navigation ' + i)
    assert.equal(await width(), narrow)
    await page.evaluate(() => window.detached.stop())
    assert.deepEqual(await counts(), [0, 0])
    assert.deepEqual(await resizeErrors(), [])
  }
}
