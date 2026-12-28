// Text ranges catch painting over a sibling even when the outer card clips overflow.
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

async function checkLayout(page, label) {
  const issues = await page.evaluate(() => {
    const problems = []
    const buttons = [...document.querySelectorAll('button')]
    for (const el of document.querySelectorAll('[class*="dou-"]')) {
      if (el.closest('pre') || !el.clientWidth) continue
      if (el.scrollWidth > el.clientWidth + 1) problems.push(`${el.className} overflow`)
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const range = new Range()
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (!node.data.includes('ProductionCustomer') || node.parentElement.closest('pre')) continue
      const box = node.parentElement.getBoundingClientRect()
      // Range includes offscreen lines of a scrollable title or body.
      const clip = node.parentElement
        .closest('[role="heading"], .dou-dialog__body, .dou-drawer__body')
        ?.getBoundingClientRect()
      range.selectNodeContents(node)
      for (const line of range.getClientRects()) {
        if (line.left < box.left - 1 || line.right > box.right + 1) problems.push(node.data)
        const top = clip ? Math.max(line.top, clip.top) : line.top
        const bottom = clip ? Math.min(line.bottom, clip.bottom) : line.bottom
        if (top >= bottom) continue
        for (const button of buttons) {
          if (button.contains(node)) continue
          const b = button.getBoundingClientRect()
          if (line.left < b.right && line.right > b.left && top < b.bottom && bottom > b.top)
            problems.push(`overlap: ${button.className}`)
        }
      }
    }
    return problems
  })
  assert.deepEqual(issues, [], label)
}

async function checkDialogPadding(page, scene) {
  const insets = await page.locator('.dou-dialog__panel').evaluate((panel) => {
    const rect = (selector) => panel.querySelector(selector).getBoundingClientRect()
    const body = rect('.dou-dialog__body')
    const content = rect(
      panel.classList.contains('dou-dialog-box')
        ? '.dou-dialog-box__content'
        : '.dou-dialog__body > div',
    )
    const title = rect('[role="heading"]')
    const field = panel.querySelector('.dou-dialog-box__field')?.getBoundingClientRect()
    return {
      left: content.left - body.left,
      right: body.right - content.right,
      top: content.top - title.bottom,
      bottom: body.bottom - (field ?? content).bottom,
      footer: getComputedStyle(panel.querySelector('footer')).padding,
      field: field && [
        field.left - title.left,
        field.top - content.bottom,
        body.right - field.right,
      ],
    }
  })
  const flush = scene.includes('flush')
  const box = !scene.startsWith('dialog')
  assert.deepEqual(
    insets,
    {
      left: flush ? 0 : box ? 52 : 20, // 20px padding + 20px icon + 12px gap
      right: flush ? 0 : 20,
      top: flush ? 0 : box ? 4 : 8,
      bottom: flush && !scene.startsWith('prompt') ? 0 : 20,
      footer: '12px 20px',
      field: scene.startsWith('prompt') ? [0, 16, 20] : undefined,
    },
    scene,
  )
}

function visibleInPanel(el) {
  const box = el.getBoundingClientRect()
  const panel = el.closest('.dou-dialog__panel').getBoundingClientRect()
  return box.left >= panel.left && box.right <= panel.right
}

async function checkWideDialog(page, url) {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto(url)
  const first = page.getByRole('button', { name: '首列' })
  const last = page.getByRole('button', { name: '末列' })
  const heading = page.getByRole('heading')
  const before = await heading.boundingBox()
  await first.focus()
  await page.keyboard.press('Tab')
  assert.ok(await last.evaluate((el) => el === document.activeElement))
  assert.ok(await last.evaluate(visibleInPanel), 'Tab brings the last column into view')
  await page.keyboard.press('Shift+Tab')
  assert.ok(await first.evaluate(visibleInPanel))
  assert.ok(!(await last.evaluate(visibleInPanel)))

  const cdp = await page.context().newCDPSession(page)
  const table = await page.locator('table').boundingBox()
  const y = table.y + table.height / 2
  const touch = (type, x) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y }] : [] })
  for (let i = 0; i < 2; i++) {
    await touch('touchStart', 305)
    for (let x = 265; x >= 25; x -= 40) await touch('touchMove', x)
    await touch('touchEnd')
  }
  await cdp.detach()
  await page.waitForFunction(visibleInPanel, await last.elementHandle(), { timeout: 3000 })
  assert.deepEqual(await heading.boundingBox(), before, 'only the contents move horizontally')

  await page.setViewportSize({ width: 360, height: 140 })
  assert.ok(await page.locator('.dou-dialog').evaluate((el) => el.scrollHeight > el.clientHeight))
  assert.ok(
    await page.locator('.dou-dialog__body').evaluate((el) => el.scrollHeight === el.clientHeight),
  )
}

async function checkPlainTable(page, url, box) {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto(url)
  const region = box ? '.dou-dialog-box__content' : '.dou-dialog__body'
  const control = box ? '.dou-dialog-box__confirm' : '.dou-dialog__close'
  await page.locator(`${region}[tabindex="0"]`).waitFor({ timeout: 3000 })
  if (!box) {
    assert.ok(await page.locator('.dou-dialog__panel:focus').count())
    await page.keyboard.press('Tab')
  }
  assert.ok(await page.locator(`${control}:focus`).count())
  await page.keyboard.press('Tab')
  assert.ok(await page.locator(`${region}:focus`).count())
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(
    (selector) => document.querySelector(selector).scrollLeft > 0,
    region,
    { timeout: 3000 },
  )
  for (const key of ['Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    assert.ok(await page.locator(`${control}:focus`).count())
    await page.keyboard.press(key)
    assert.ok(await page.locator(`${region}:focus`).count())
  }
  await page.setViewportSize({ width: 840, height: 640 })
  await page.locator(`${region}:not([tabindex])`).waitFor({ timeout: 3000 })
}

async function checkInfiniteDialog(page, url, fullscreen) {
  await page.setViewportSize({ width: 360, height: 480 })
  await page.goto(url)
  await page.getByText('文件 20', { exact: true }).waitFor()
  const next = page.getByText('文件 21', { exact: true })
  assert.equal(await next.count(), 0)
  const scroller = page.locator(fullscreen ? '.dou-dialog__body' : '.dou-dialog')
  assert.ok(
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop > 0
    }),
  )
  await next.waitFor({ timeout: 3000 })
}

let browser
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/long-text.html?scene=`
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const page = await browser.newPage({ hasTouch: true, reducedMotion: 'reduce' })
  page.setDefaultNavigationTimeout(90000)
  page.setDefaultNavigationTimeout(90000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  for (const scene of ['cards', 'message', 'feedback']) {
    await page.goto(url + scene)
    await page.locator('#app > :first-child').waitFor()
    for (const width of [960, 360, 390, 960]) {
      await page.setViewportSize({ width, height: 800 })
      await checkLayout(page, `${scene} ${width}px`)
      if (scene === 'feedback') {
        const fields = await page
          .locator('.dou-form--horizontal .dou-input')
          .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left))
        assert.equal(fields[0], fields[1], 'shared label column')
        assert.ok(fields[0] < width / 2, 'reserve room for the input')
        assert.equal(fields[2], 16 + 90 + 16, 'explicit label width')
        const fixed = page.locator('.dou-form--horizontal.is-fixed-label')
        assert.match(
          await fixed.evaluate((el) => getComputedStyle(el).gridTemplateColumns),
          /^110px /,
        )
        const whitespace = await page
          .locator('.dou-form .dou-form-item__label')
          .evaluateAll((labels) => labels.map((el) => getComputedStyle(el).whiteSpace))
        assert.deepEqual(whitespace, ['normal', 'normal', 'normal', 'normal', 'nowrap'])
      }
    }
    await page.setViewportSize({ width: 720, height: 800 })
    await page.locator('html').evaluate((el) => {
      el.dataset.douTheme = 'dark'
      el.style.zoom = '2'
    })
    await checkLayout(page, `${scene} dark, 200%`)
    if (scene === 'feedback') {
      await page.locator('#app').evaluate((el) => el.classList.add('dou-prose'))
      await checkLayout(page, 'feedback inside prose')
      await page.locator('.dou-alert__close').click()
      await page.locator('.dou-banner__close').click()
    } else {
      assert.ok(
        await page.locator('pre').evaluate((el, horizontal) => {
          if (horizontal) el.scrollLeft = el.scrollWidth
          else el.scrollTop = el.scrollHeight
          return horizontal ? el.scrollLeft > 0 : el.scrollTop > 0
        }, scene === 'cards'),
        'code scrolls locally',
      )
      const options = page.locator('.dou-chat-question__option')
      assert.equal(await options.count(), 2)
      await options.last().click()
      if (scene === 'cards') {
        assert.match(await page.locator('.dou-chat-question__answer').textContent(), /_v2$/)
        await checkLayout(page, 'selected version')
      }
    }
    process.stdout.write(`PASS ${scene}\n`)
  }

  for (const scene of [
    'alert',
    'confirm',
    'prompt',
    'dialog',
    'alert&flush',
    'confirm&flush',
    'prompt&flush',
    'dialog&flush',
    'drawer',
    'dialog&long',
    'dialog&long&flush',
    'drawer&long',
  ]) {
    await page.setViewportSize({ width: 360, height: scene.includes('long') ? 240 : 640 })
    await page.goto(url + scene)
    const title = page.getByRole('heading')
    await title.waitFor()
    await checkLayout(page, scene)
    if (!scene.startsWith('drawer')) await checkDialogPadding(page, scene)
    await page.setViewportSize({ width: 390, height: 640 })
    await checkLayout(page, `${scene} 390px`)
    await page.setViewportSize({ width: 360, height: 240 })
    if (scene.includes('long')) {
      if (scene.startsWith('dialog')) await page.locator('.dou-dialog__fullscreen').click()
      await checkLayout(page, `constrained ${scene}`)
      for (const part of [title, page.locator('.dou-dialog__body, .dou-drawer__body')]) {
        assert.ok(
          await part.evaluate((el) => {
            el.scrollTop = el.scrollHeight
            return el.scrollTop > 0 && el.clientHeight >= 28
          }),
          `${scene}: independently scrollable text`,
        )
      }
      assert.ok(
        await page
          .locator('footer button')
          .last()
          .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
      )
      await page.setViewportSize({ width: 360, height: 160 })
      await page.locator('footer button').last().click()
      assert.ok(await page.locator('footer').evaluate((el) => el.scrollTop > 0))
      await page.locator('footer button').first().click()
    }
    await page.keyboard.press('Escape')
    await title.waitFor({ state: 'hidden' })
    process.stdout.write(`PASS ${scene}\n`)
  }
  for (const scene of ['wide', 'wide&prompt']) {
    await checkWideDialog(page, url + scene)
    process.stdout.write(`PASS ${scene}\n`)
  }
  for (const scene of ['wide&plain', 'wide&plain&alert']) {
    await checkPlainTable(page, url + scene, scene.includes('alert'))
    process.stdout.write(`PASS ${scene}\n`)
  }
  for (const scene of ['infinite', 'infinite&alert', 'infinite&fullscreen']) {
    await checkInfiniteDialog(page, url + scene, scene.includes('fullscreen'))
    process.stdout.write(`PASS ${scene}\n`)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
