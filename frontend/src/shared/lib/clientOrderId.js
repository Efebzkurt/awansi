/**
 * A client order id every venue accepts: thirty-two lower case hex digits.
 *
 * Hyperliquid's shape: a 128-bit number the venue client writes as 0x and
 * these 32 digits, sixteen random bytes in hex.
 */
export function newClientOrderID() {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  let out = ''
  for (const byte of b) out += byte.toString(16).padStart(2, '0')
  return out
}
