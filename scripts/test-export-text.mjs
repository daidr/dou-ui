// Run after `bun run gen`: node scripts/test-export-text.mjs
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
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  page.setDefaultNavigationTimeout(90000)
  const error = new Promise((_, reject) => page.once('pageerror', reject))
  const loaded = page.goto(`http://127.0.0.1:${server.httpServer.address().port}/export-text.html`)
  const output = page.locator('output:not(:empty)')
  const result = JSON.parse(await Promise.race([loaded.then(() => output.textContent()), error]))
  process.stdout.write(`${JSON.stringify(result)}\n`)
  assert.ok(result.complete && result.widths.every((width) => width <= 72.5))
  assert.match(result.header, /…$/u)
  assert.match(result.flow, /128\u00a0GB/u)
  assert.deepEqual(
    result.sizes,
    [16, 14, 18].map((size) => ({ page: `${size}px`, exported: String(size), same: true })),
  )
  for (const label of result.labels) assert.match(label, /60%$/u)
  // Three fresh charts, then 100 live data updates in the last chart.
  for (const [i, limit] of [12, 16, 20, 1600].entries()) {
    assert.ok(result.reads[i] > 0 && result.reads[i] <= limit, `layout reads: ${result.reads}`)
  }
} finally {
  await browser?.close()
  await server.close()
}
