/**
 * A colour typed as a code, read the way somebody types it: with or without
 * the hash, either case, spaces around it. Six digits, returned lower case
 * with its hash; anything else is null.
 */
export function parseHex(s) {
  const t = String(s || '').trim().replace(/^#?/, '#')
  return /^#[0-9a-f]{6}$/i.test(t) ? t.toLowerCase() : null
}
