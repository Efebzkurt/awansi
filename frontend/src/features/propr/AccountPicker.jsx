import { useEffect, useState } from 'react'
import Picker from '../../shared/ui/Picker.jsx'
import { proprAccounts } from '../../shared/api/account.js'
import { fmt } from '../../shared/lib/format.js'

// When a challenge started, as "7 Dec", in UTC like Propr's day.
function startedOn(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/**
 * The picker's rows: every active challenge, with when it started and its
 * balance. Two of one kind share a name ("Free Trial 5,000" twice on
 * 2026-12-07), so the date is what tells them apart, on the button as well
 * where a name is not the only one.
 */
export function accountOptions(list) {
  const all = list || []
  const named = (label) => all.filter((x) => x.label === label).length
  return all.map((a) => {
    const on = startedOn(a.started_at)
    return {
      value: a.account_id,
      label: [a.label, on, `${fmt(a.balance)} USDC`].filter(Boolean).join(' \u00b7 '),
      button: named(a.label) > 1 && on ? `${a.label}, ${on}` : a.label,
    }
  })
}

/**
 * The challenges the Propr key holds, `[{ account_id, label, balance, trial,
 * started_at, trading }]`, read while `on` and again whenever `again` changes
 * (the connections, which are read again after a switch). Null until the
 * first answer; one that fails leaves the last list.
 */
export function useProprAccounts(on, again) {
  const [list, setList] = useState(null)
  useEffect(() => {
    if (!on) return undefined
    let live = true
    proprAccounts()
      .then((j) => { if (live) setList(j?.accounts || []) })
      .catch(() => {})
    return () => { live = false }
  }, [on, again])
  return [list, setList]
}

/**
 * Which Propr challenge is traded, as a select, where the key holds more than
 * one. Propr's own site moves between them, and so does this: the one chosen
 * is traded by the page and by what fires with no tab open (held breakouts,
 * brackets). See handleProprUseAccount.
 *
 * `onChoose(id, label)` does the switch and returns the new list; a refusal
 * (something still open on the account traded now) is the caller's to say.
 */
export default function AccountPicker({ accounts, onChoose, className = '' }) {
  if (!(accounts?.length > 1)) return null
  const trading = accounts.find((a) => a.trading)
  return (
    <Picker
      label="Propr account"
      className={`sel-btn sel-sm ${className}`.trim()}
      options={accountOptions(accounts)}
      value={trading?.account_id}
      onChange={(id) => {
        const to = accounts.find((a) => a.account_id === id)
        if (to && !to.trading) onChoose(id, to.label)
      }}
    />
  )
}
