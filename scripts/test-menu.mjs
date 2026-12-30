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

async function layout(menu) {
  return menu.evaluate(async (nav) => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    return [...nav.querySelectorAll('.dou-menu__item')].map((button) => {
      const rect = (selector) => button.querySelector(selector).getBoundingClientRect()
      const stats = button.querySelector('.stats')
      const pr = button.parentElement.querySelector(':scope > .dou-menu__actions a')
      const action = pr?.getBoundingClientRect()
      return {
        time: rect('time').right,
        progress: rect('.summary + span').right,
        titleHeight: rect('.title').height,
        ellipsis: [...button.querySelectorAll('.title, .summary')].every(
          (el) =>
            el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
        ),
        space: parseFloat(getComputedStyle(stats).paddingInlineEnd),
        measured: parseFloat(getComputedStyle(stats).getPropertyValue('--dou-menu-actions-width')),
        width: action?.width ?? 0,
        aligned: action && Math.abs(action.bottom - rect('.stats').bottom) < 1,
        fits:
          stats.scrollWidth <= stats.clientWidth &&
          (!action || rect('.stats > :last-child').right < action.left),
      }
    })
  })
}

function checkSpace(row) {
  assert.ok(Math.abs(row.measured - row.width) < 1)
  assert.ok(Math.abs(row.space - (row.width ? row.width + 6 : 0)) < 1)
  if (row.width) assert.ok(row.aligned)
  assert.ok(row.fits)
}

let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const url = `http://127.0.0.1:${server.httpServer.address().port}/menu.html`
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  await page.goto(url, { timeout: 90000 })
  const narrow = page.locator('#narrow')
  const [linked, plain] = await layout(narrow)
  assert.equal((await narrow.boundingBox()).width, 220)
  assert.equal(linked.time, plain.time)
  assert.equal(linked.progress, plain.progress)
  assert.equal(linked.titleHeight, 20)
  assert.ok(linked.ellipsis && linked.width > 0)
  checkSpace(linked)
  checkSpace(plain)
  const [original, originalPlain] = await layout(page.locator('#default'))
  assert.ok(originalPlain.time - original.time > original.width)
  assert.equal(original.space, 0)

  const wide = page.locator('#wide')
  assert.equal((await wide.boundingBox()).width, 382)
  const parent = wide.locator('button').first()
  const link = wide.locator('a')
  const [hidden, child] = await layout(wide)
  assert.ok(hidden.titleHeight > linked.titleHeight)
  assert.ok(hidden.width > 0 && !(await link.isVisible()))
  checkSpace(hidden)
  checkSpace(child)
  await parent.focus()
  await page.keyboard.press('Tab')
  assert.ok(await link.evaluate((el) => el === document.activeElement))
  assert.deepEqual((await layout(wide))[0], hidden)
  await parent.locator('.title').evaluate((el) => (el.style.whiteSpace = 'nowrap'))
  const [shorter] = await layout(wide)
  assert.equal(shorter.titleHeight, linked.titleHeight)
  checkSpace(shorter)
  await page.keyboard.press('Enter')
  const [longer] = await layout(wide)
  assert.ok(longer.width > hidden.width)
  assert.equal(longer.time, hidden.time)
  checkSpace(longer)
  await link.click()
  const [removed] = await layout(wide)
  assert.equal(removed.width, 0)
  checkSpace(removed)
  assert.ok(await parent.evaluate((el) => el === document.activeElement))
  assert.equal(await parent.getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('ArrowDown')
  assert.ok(await wide.locator('ul ul button:focus').count())

  await page.locator('#dismiss .dou-button').click()
  assert.ok(
    await page.locator('#dismiss .dou-menu__item:focus').count(),
    'default item regains focus',
  )

  const described = page.locator('#described')
  const action = await described.locator('.dou-menu__actions').boundingBox()
  const description = await described.locator('.dou-menu__description').boundingBox()
  assert.equal(description.height, 24)
  assert.ok(Math.abs(action.y + action.height - description.y - description.height) < 1)
  const space = () =>
    described.locator('.stats').evaluate(async (el) => {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return parseFloat(getComputedStyle(el).paddingInlineEnd)
    })
  const before = await space()
  assert.ok(Math.abs(before - action.width - 6) < 1)
  await page.locator('#toggle').click()
  assert.equal(await space(), 0)
  await page.locator('#toggle').click()
  assert.equal(await space(), before)

  const touch = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 720 } })
  await touch.goto(url)
  const mobile = touch.locator('#wide')
  checkSpace((await layout(mobile))[0])
  await mobile.locator('a').tap()
  assert.equal(await mobile.locator('a').textContent(), '#12345')
  assert.equal(await mobile.locator('button').first().getAttribute('aria-expanded'), 'true')
  await touch.locator('#narrow .title').first().tap()
  assert.equal(await touch.locator('#narrow [aria-current="page"]').count(), 1)

  const progress = touch.locator('#buttons .progress')
  await touch.locator('#buttons').scrollIntoViewIfNeeded()
  const box = await progress.boundingBox()
  await touch.touchscreen.tap(box.x + box.width - 10, box.y + box.height - 4)
  const stats = touch.locator('#buttons .stats')
  assert.equal(await stats.textContent(), '审阅 0 次，选择 1 次')
  const icon = touch.locator('#buttons .dou-button.is-icon-only')
  const text = await stats.locator('span').boundingBox()
  const button = await icon.boundingBox()
  assert.ok(Math.abs(button.x - text.x - text.width - 6) < 1)
  const edge = { x: text.x + text.width - 1, y: text.y + text.height / 2 }
  assert.ok(
    await stats.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), edge),
  )
  await touch.touchscreen.tap(edge.x, edge.y)
  assert.equal(await stats.textContent(), '审阅 0 次，选择 2 次')
  await icon.tap()
  assert.equal(await stats.textContent(), '审阅 1 次，选择 2 次')
} finally {
  await browser?.close()
  await server.close()
}
