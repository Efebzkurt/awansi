import { demoFetch } from './demo.js'

/**
 * On the dev server only, `?as=demo` makes the page an account with made-up
 * positions, orders and a balance, for working on how those look without
 * opening a trade. No write leaves the browser; see demo.js.
 */
export function demoPreview() {
  return previewAs() === 'demo'
}

/**
 * Which account the dev server is pretending to be, from `?as=`: 'demo' (see
 * above). Empty otherwise, and always empty on a production build.
 *
 * @returns {'demo'|''}
 */
export function previewAs() {
  if (!import.meta.env.DEV) return ''
  return new URLSearchParams(location.search).get('as') === 'demo' ? 'demo' : ''
}

/**
 * fetch, through the dev server's demo account when it is on.
 *
 * Every call goes through here rather than calling fetch directly, so the
 * demo has one place to answer from. No credential rides on it: the daemon
 * answers only on loopback and knows whose terminal it is.
 */
export async function authFetch(url, opts = {}) {
  // DEV written out here rather than left to demoPreview: this is what lets a
  // production build drop demo.js whole, rather than ship it switched off.
  if (import.meta.env.DEV && demoPreview()) return demoFetch(url, opts)
  return fetch(url, opts)
}

/**
 * An error that remembers which answer produced it.
 *
 * The message is still the server's sentence, so every existing `catch` that
 * shows `e.message` is unchanged. What is new is the status: "pay for this"
 * and "that did not work" are different answers with different buttons, and
 * without the code they arrive here as the same string.
 *
 * `body` is the rest of what the server said. A refusal is not always only a
 * sentence: preflight sends back everything it managed to learn about a key
 * beside the reason it was rejected, and that is what lets the dialog show
 * which check failed rather than only that one did. Keeping the sentence in
 * `message` and the rest here means no existing caller has to care.
 */
export class HttpError extends Error {
  constructor(message, status, body = null) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.body = body
  }
}

/** POST or DELETE, with the error unwrapped. */
export async function send(url, { method = 'POST', body } = {}) {
  const r = await authFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) {
    const text = await r.text().catch(() => '')
    let msg = text.slice(0, 200)
    let body = null
    try {
      body = JSON.parse(text)
      msg = body.error || msg
    } catch {
      // Not JSON. The truncated body is the best message available.
    }
    throw new HttpError(msg || `${method} ${url}: ${r.status}`, r.status, body)
  }
  return r.status === 204 ? null : r.json().catch(() => null)
}
