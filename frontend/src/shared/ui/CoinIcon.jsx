import { useEffect, useState } from 'react'

/**
 * One coin's logo, served by the daemon rather than fetched from anywhere.
 *
 * The icon endpoint fetches it once from CoinGecko, keeps it on disk and serves
 * it from there afterwards, so the browser only ever talks to loopback. A coin
 * it cannot find 404s, and that is a normal answer rather than an error: the
 * fallback is the ticker in a circle, which is what a logo was standing in for.
 *
 * `cls` names the pair of classes the caller styles, `<cls>-logo` and
 * `<cls>-mark`, because the watchlist's column and a history row's market cell
 * want the same thing at different sizes. Below 18px three letters do not fit
 * in the circle, so a small one says the first.
 *
 * A market on a builder exchange (`dex`, xyz) is a share, an index, a metal
 * or a currency, and never a coin: CoinGecko's logo for its ticker would be
 * some token's, GOLD's or TSLA's. It asks with `?dex=`, which the daemon
 * answers with Hyperliquid's own picture for the market, kept in the binary,
 * or a 404 and so the lettermark.
 */
export function CoinIcon({ base, cls = 'coin', size = 20, dex = '' }) {
  const [failed, setFailed] = useState(false)
  // Reset when the row is reused for another coin, or a single 404 would leave
  // every later coin in that position drawn as a lettermark.
  useEffect(() => { setFailed(false) }, [base, dex])

  if (failed) {
    return <span className={`${cls}-mark`} aria-hidden="true">{base.slice(0, size < 18 ? 1 : 3)}</span>
  }
  const src = `/api/coin-icon/${encodeURIComponent(base)}${dex ? `?dex=${encodeURIComponent(dex)}` : ''}`
  return (
    <img
      className={`${cls}-logo`}
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}
