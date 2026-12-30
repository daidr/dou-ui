// Each suite owns its Vite server and browser. Run them in order so that
// suites sharing a Vite cache or exercising the clipboard don't interfere.
for (const suite of [
  'popover-layout',
  'long-text',
  'range-layout',
  'draft',
  'ellipsis-layout',
  'menu',
  'mindmap',
  'export-text',
  'data-fonts',
]) {
  process.stdout.write(`Running test-${suite}.mjs\n`)
  await import(`./test-${suite}.mjs`)
}
