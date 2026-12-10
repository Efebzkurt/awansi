import { useEffect, useState } from 'react'
import TextField from './TextField.jsx'
import { parseHex } from '../lib/hex.js'

/**
 * A colour's code, typed: the box under a colour grid, and the one in the
 * picker the grid's plus opens.
 *
 * Shows the colour it is given until somebody types, and then what they typed,
 * which may not be a colour yet. Each time the text is a whole code it is
 * handed on, so the colour follows the typing; a part of one is marked and
 * left alone. Leaving the box, or the colour changing from elsewhere (a drag,
 * a swatch), puts the colour's own code back.
 *
 * `onValid` hears whether the text is a colour, for a caller with a button
 * that should not keep a half typed one. Enter is `onEnter`, only on a code.
 */
export default function HexField({ value, onColour, onEnter, onValid, className = '', label = 'hex', ...rest }) {
  const [typed, setTyped] = useState(null)
  const bad = typed !== null && !parseHex(typed)

  // The colour changed under the box, so the box says it.
  useEffect(() => {
    setTyped(null)
    onValid?.(true)
    // onValid is the caller's setter, not something to follow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const onChange = (e) => {
    const text = e.target.value
    setTyped(text)
    const c = parseHex(text)
    onValid?.(!!c)
    if (c) onColour(c)
  }

  return (
    <TextField
      className={['hex-field', bad ? 'bad' : '', className].filter(Boolean).join(' ')}
      value={typed ?? String(value || '').toUpperCase()}
      onChange={onChange}
      onBlur={() => { setTyped(null); onValid?.(true) }}
      onKeyDown={(e) => { if (e.key === 'Enter' && !bad) onEnter?.() }}
      placeholder="#RRGGBB"
      spellCheck={false}
      autoComplete="off"
      maxLength={7}
      aria-label={label}
      aria-invalid={bad}
      {...rest}
    />
  )
}
