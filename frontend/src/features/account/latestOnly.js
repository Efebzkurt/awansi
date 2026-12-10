/**
 * One request at a time per key, and only the latest one asked for since.
 *
 * Moving a target or a stop is a read, a cancel and a place at the venue, and
 * dragging a level three times in a second sent three of them at once. They
 * overlapped, the later ones tried to withdraw a stop the first had already
 * taken off, and the venue refused them. So while one is out, the next is held,
 * and a third replaces the second rather than queueing behind it: what ends up
 * at the venue is where the level was last let go, in at most two requests.
 *
 * Every caller is answered with how the last request went, since that is the
 * one whose levels are at the venue. A request that was replaced before it was
 * sent never runs.
 *
 * `run(key, task)` takes a task that returns a promise, and returns a promise.
 * `busy(key)` says whether one is out on that key.
 */
export function latestOnly() {
  const runs = new Map()

  const run = (key, task) => new Promise((resolve, reject) => {
    const live = runs.get(key)
    if (live) {
      live.next = task
      live.waiters.push([resolve, reject])
      return
    }
    const mine = { next: null, waiters: [[resolve, reject]] }
    runs.set(key, mine)
    ;(async () => {
      let current = task
      let ok = false
      let out
      let err
      for (;;) {
        try {
          out = await current()
          ok = true
        } catch (e) {
          err = e
          ok = false
        }
        if (!mine.next) break
        current = mine.next
        mine.next = null
      }
      runs.delete(key)
      for (const [res, rej] of mine.waiters) {
        if (ok) res(out)
        else rej(err)
      }
    })()
  })

  return { run, busy: (key) => runs.has(key) }
}
