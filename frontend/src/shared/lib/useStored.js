import { useEffect, useRef, useState } from 'react'

/**
 * State that outlives the tab, kept in localStorage under one key.
 *
 * Written out by hand five times in App before it lived here: a lazy initial
 * read inside a try, because storage throws in a private window and when site
 * data is blocked, and an effect writing every change back inside another.
 *
 * `read` gets the stored string, or null when there is none or storage cannot
 * be read, and returns the value to start from; it is also what answers when
 * it throws, called again with null. `write` turns the value back into a
 * string. Read once, on mount, as useState's initialiser is.
 */
export function useStored(key, read, write = String) {
  const [value, setValue] = useState(() => {
    try {
      return read(localStorage.getItem(key))
    } catch {
      return read(null)
    }
  })
  // The writer is taken from the latest render rather than being a dependency,
  // so an inline function does not write the same value on every render.
  const writeRef = useRef(write)
  writeRef.current = write
  useEffect(() => {
    try { localStorage.setItem(key, writeRef.current(value)) } catch { /* private mode */ }
  }, [key, value])
  return [value, setValue]
}
