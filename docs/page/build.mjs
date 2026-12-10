// Builds the readable page of docs/codebase.md, the one published as an
// artifact so the documentation can be read on any device.
//
// The Markdown is the source and lives in the repo; this only puts it inside
// template.html, which renders it in the browser. Run it after editing the
// document, then republish the output to the same artifact link:
//
//   node docs/page/build.mjs <out.html>
//
// With no argument it writes docs/page/codebase.html, which is gitignored.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const markdown = readFileSync(join(here, '..', 'codebase.md'), 'utf8')
const template = readFileSync(join(here, 'template.html'), 'utf8')

// The document sits inside a script element, which ends at the first
// "</script" whatever surrounds it. Escaped, it stays text.
const safe = markdown.replace(/<\/script/gi, '<\\/script')
const out = process.argv[2] || join(here, 'codebase.html')

writeFileSync(out, template.replace('{{MARKDOWN}}', () => safe))
console.log(`wrote ${out}`)
