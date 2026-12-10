// Connecting an exchange, choosing one, and the settings this terminal writes
// at the venue: leverage and margin type. See useAccount.js.

import { useCallback, useRef } from 'react'
import * as api from '../../shared/api/account.js'
import { nameOf } from '../../shared/lib/venues.js'

export function useVenueSettings({
  me, toast, refreshConnections,
  setBusy, setBalances, setVenueState, setLeverages, setMarginTypes,
}) {
  // The open socket's sender, handed over by whoever owns it.
  //
  // A key is added over HTTP, but what carries balances and positions is the
  // websocket, and it subscribed to the exchanges that existed when it opened,
  // for the first key anybody connects, that is none. So the socket is told
  // to look again. Without this the balance stays at $0 until the tab is
  // reloaded, which reads as a key that did not take.
  const socket = useRef(null)
  const bindSocket = useCallback((fn) => { socket.current = fn }, [])
  const resyncAccounts = useCallback(() => { socket.current?.({ t: 'accounts' }) }, [])

  // Connecting a key, by whatever route it reaches the server.
  //
  // Pasting a key is one request. Connecting a Hyperliquid wallet is two with
  // a signature between them, and ends the same way: a key the server holds.
  // Whichever it was, what follows is the same, so it is said once.
  const connectWith = useCallback(async (venue, submit) => {
    setBusy(true)
    try {
      const r = await submit()
      await refreshConnections()
      resyncAccounts()
      toast({ kind: 'ok', title: `${nameOf(venue)} Connected` })
      return r
    } finally {
      setBusy(false)
    }
  }, [refreshConnections, resyncAccounts, toast, setBusy])

  const connect = useCallback(
    (payload) => connectWith(payload.venue, () => api.connectExchange(payload)),
    [connectWith],
  )

  // Trade another account under a key that reads more than one, Propr's
  // challenges. The server opens the account again on the one chosen, so the
  // socket is told to look again, as after a new key.
  const chooseAccount = useCallback(async (v, accountId, label) => {
    setBusy(true)
    try {
      const r = await api.chooseProprAccount(accountId)
      resyncAccounts()
      toast({ kind: 'ok', title: 'Account Changed', detail: `${nameOf(v)}: trading ${label}` })
      return r
    } finally {
      await refreshConnections()
      setBusy(false)
    }
  }, [refreshConnections, resyncAccounts, toast, setBusy])

  // Ask a venue to check a key it already holds.
  //
  // Refreshes the stored checklist. Nothing about the key travels: the server
  // reads the row it sealed and the browser only ever sees the answer.
  const verify = useCallback(async (v) => {
    setBusy(true)
    try {
      const r = await api.verifyExchange(v)
      resyncAccounts()
      toast({
        kind: 'ok',
        title: 'Key Checked',
        detail: `${nameOf(v)} answered`,
      })
      return r
    } finally {
      // Whichever way it went. A refusal writes the new checklist on the server
      // too, and reading it back only on success left the panel showing ticks
      // from the day the key was pasted next to a sentence saying the account
      // had changed since. The two halves of one answer disagreeing is worse
      // than either of them alone.
      await refreshConnections()
      setBusy(false)
    }
  }, [refreshConnections, resyncAccounts, toast, setBusy])

  const disconnect = useCallback(async (v) => {
    setBusy(true)
    try {
      await api.disconnectExchange(v)
      await refreshConnections()
      resyncAccounts()
      setBalances((p) => { const n = { ...p }; delete n[v]; return n })
      toast({ kind: 'ok', title: `${nameOf(v)} Disconnected` })
    } finally {
      setBusy(false)
    }
  }, [refreshConnections, resyncAccounts, toast, setBalances, setBusy])

  const setVenue = useCallback(async (v) => {
    setVenueState(v)
    if (!me.authed) return
    try {
      await api.selectVenue(v)
    } catch (e) {
      toast({ kind: 'error', title: 'Could Not Switch Exchange', detail: String(e.message || e) })
    }
  }, [me.authed, toast, setVenueState])

  // Put one market into cross or isolated at the venue.
  //
  // The state asked for rather than a toggle, so two tabs cannot land on
  // opposite answers. Per market, because that is the only scope the venue
  // gives the setting: there is no account-wide value, which is why this control
  // lives in the ticket beside the leverage that shares its scope.
  //
  // The new word is stored on success and not before. A control that moves on
  // the press and then finds the venue refused has told the reader their
  // position is walled off when it is not.
  // One market's leverage, written to the venue. Stored on success and not
  // before, for the margin type's reason below: a figure that moved before the
  // venue agreed is a ticket sizing against a multiplier the exchange does not
  // have. A refusal is thrown for the caller to say.
  const setLeverage = useCallback(async (v, symbol, lev) => {
    if (!v || !symbol) return
    await api.setLeverage(v, symbol, lev)
    setLeverages((prev) => ({ ...prev, [symbol]: lev }))
  }, [setLeverages])

  const setMarginType = useCallback(async (v, symbol, mode) => {
    if (!v || !symbol) return
    setBusy(true)
    try {
      await api.setMarginType(v, symbol, mode)
      setMarginTypes((prev) => ({ ...prev, [symbol]: mode }))
    } finally {
      setBusy(false)
    }
  }, [setBusy, setMarginTypes])


  return {
    bindSocket, resyncAccounts, connect, connectWith, verify, chooseAccount, disconnect, setVenue,
    setLeverage, setMarginType,
  }
}
