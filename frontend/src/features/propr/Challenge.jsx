import { useEffect, useMemo, useState } from 'react'
import { authFetch } from '../../shared/api/session.js'
import { fmt } from '../../shared/lib/format.js'
import { asLoss, asSigned, challengeFigures } from './challenge.js'
import './propr.css'

// How often the challenge is read while Propr is connected. A fill reads it at
// once as well, which is when it moves most.
const EVERY_MS = 15000

/**
 * The active challenge's figures, read while `on`, at once after a Propr
 * fill, and at once whenever `again` changes: the connections, which are
 * read again after the challenge traded is switched.
 */
export function useChallenge(on, fills, again) {
  const [data, setData] = useState(null)
  const lastFill = fills?.[0]?.venue === 'propr' ? fills[0].venue_trade_id : ''
  useEffect(() => {
    if (!on) return undefined
    let live = true
    const read = async () => {
      try {
        const r = await authFetch('/api/propr/challenge')
        if (!r.ok) return
        const j = await r.json()
        if (live) setData(j)
      } catch {
        // The last reading stays on screen; the next tick tries again.
      }
    }
    read()
    const id = setInterval(read, EVERY_MS)
    return () => { live = false; clearInterval(id) }
  }, [on, lastFill, again])
  return useMemo(() => (on ? challengeFigures(data) : null), [on, data])
}

// Spans throughout: the rules are drawn inside Propr's row in the balance
// menu, which is a button, and a button holds nothing else.
function Rule({ label, value, used, warn, loss }) {
  return (
    <span className={`chal-rule${loss ? ' chal-loss' : ''}${warn ? ' chal-warn' : ''}`}>
      <span className="chal-line">
        <span className="chal-label">{label}</span>
        <span className="chal-value">{value}</span>
      </span>
      <span className="chal-track" aria-hidden="true">
        <span className="chal-fill" style={{ width: `${Math.round(used * 100)}%` }} />
      </span>
    </span>
  )
}

/**
 * Where the Propr challenge stands, inside Propr's row in the balance menu: the
 * challenge's name, the target, what is lost so far of the drawdown, and the
 * day's result against the daily limit, shown as a gain on a day in profit
 * since the daily floor stays where the day began. The figures are Propr's own rules on Propr's equity; the daily loss is worked out
 * from today's trades, as Propr's screen shows it.
 */
//
// `name` stands in for the challenge's name: the balance menu puts the
// account picker there when the key holds more than one challenge. Drawn as
// a div there (`as`), since it sits under the row rather than inside it.
export default function ChallengeRules({ figures, className = '', name = null, as: Tag = 'span' }) {
  if (!figures) return null
  const { target, drawdown, daily } = figures
  return (
    <Tag className={['chal-rules', figures.breached && 'chal-breached', className].filter(Boolean).join(' ')}>
      {name || <span className="chal-name">{figures.label}</span>}
      <Rule
        label="Profit Target"
        value={`${fmt(figures.pnl)} / ${fmt(target.gain)}`}
        used={target.progress}
      />
      <Rule
        label="Drawdown"
        value={`${asLoss(drawdown.lost)} / ${asLoss(drawdown.limit)}`}
        used={drawdown.used}
        warn={drawdown.used >= 0.75}
        loss
      />
      <Rule
        label="Daily Loss"
        value={`${asSigned(daily.pnl)} / ${asLoss(daily.limit)}`}
        used={daily.used}
        warn={daily.used >= 0.75}
        loss
      />
    </Tag>
  )
}
