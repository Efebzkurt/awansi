import { useEffect, useRef } from 'react'

/**
 * Whether to open the exchanges dialog on its own.
 *
 * A signed-in account with no working exchange can look at every chart and
 * trade none of them, and the way to change that was the Connect in the
 * account menu, which nobody had been shown. So the terminal opens the
 * dialog itself, the moment it knows: signed in, the server's list of
 * connections has answered, and nothing on it works. A key that has stopped
 * working counts as none, since the dialog is also where it is renewed.
 *
 * @param {{authed: boolean, known: boolean, connected: string[]}} state
 */
export function shouldPromptConnect({ authed, known, connected }) {
  return Boolean(authed && known && connected.length === 0)
}

/**
 * Opens the exchanges dialog once per visit, for an account with nothing
 * connected: on opening the terminal and on signing in, which is a new visit
 * too. Asked once, whatever the answer: shut, the dialog stays shut until the
 * next visit, and the account menu's Connect is the way back to it.
 *
 * @param {{authed: boolean, known: boolean, connected: string[], onPrompt: () => void}} args
 */
export default function useConnectPrompt({ authed, known, connected, onPrompt }) {
  const asked = useRef(false)
  const latest = useRef(onPrompt)
  latest.current = onPrompt

  useEffect(() => {
    if (asked.current || !authed || !known) return
    asked.current = true
    if (shouldPromptConnect({ authed, known, connected })) latest.current?.()
  }, [authed, known, connected])
}
