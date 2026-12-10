/**
 * The two hand-written checks, run by the runner rather than by hand.
 *
 * indicators.check.mjs and series.check.mjs predate having a test runner at
 * all, and they are deliberately left exactly as they were. The indicator one
 * in particular earns its keep by computing every function a second time from
 * its definition, in the slowest and most obvious way, with nothing imported
 * from the module under test, and rewriting that into cases would be how the
 * second opinion quietly becomes the same opinion twice.
 *
 * So this does the one thing they were missing: makes them run without somebody
 * remembering to run them. Each is spawned as its own process and its exit code
 * is the assertion, which is what those scripts already report.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))

/** Runs one check script, and fails the test with its output if it exits non-zero. */
function run(script, args = []) {
  try {
    execFileSync(process.execPath, [...args, join(here, script)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    // The scripts print one line per check and exit 1 on the first failure, so
    // their own output is a better message than anything constructed here.
    throw new Error(`${script} failed:\n${err.stdout || ''}${err.stderr || ''}`)
  }
}

describe('the checks that predate the runner', () => {
  it('every indicator agrees with a naive second computation', () => {
    run('indicators.check.mjs')
  })

  // series.ts is TypeScript, and this is the only place in the project that
  // executes a .ts file outside Vite's own transform.
  it('prepending history moves no existing bar', () => {
    run('series.check.mjs', ['--experimental-strip-types', '--no-warnings'])
  })
})
