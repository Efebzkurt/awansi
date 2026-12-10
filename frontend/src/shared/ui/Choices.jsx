import { useId, useRef } from 'react'

const STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/**
 * One of a few, and exactly one, with what each one means written inside it.
 *
 * A card per option rather than a row of buttons with a sentence under them.
 * The sentence could only describe one option at a time, and it described the
 * one already chosen, so what somebody needs before choosing, what the other
 * option would do, only appeared after they had chosen it. Here every option
 * says what it does whether it is chosen or not.
 *
 * Each card carries a radio mark, the shape everybody already reads as "pick
 * one of these", so the pair cannot be mistaken for two switches that turn on
 * and off by themselves.
 *
 * Choosing here selects and does nothing else. Whatever acts on the selection,
 * the Confirm button in the asset mode picker, sits outside this, which is what
 * lets it follow the usual radio pattern to the letter: one stop on the Tab key,
 * the arrow keys carry the selection along with the focus, and Space selects
 * the card that has it. The title names each card and the description is
 * attached to it rather than read as part of the name.
 *
 * `description` is a sentence, or a list of short points drawn one to a line.
 * Points are what a venue's own settings use for a choice like this, and three
 * facts side by side compare better down two cards than inside two paragraphs.
 *
 * `disabled` on one option takes that card alone out of reach, for a choice
 * the venue will not accept in the state the account is in. It dims, unlike the
 * whole group waiting on a read, and its description should say why.
 *
 * `value` may match no option, a setting not read yet. Then nothing is lit, and
 * the caller should pass `disabled` so nothing can be picked on a guess.
 */
export default function Choices({
  label,
  options,
  value,
  onChange,
  disabled = false,
  className = '',
}) {
  const id = useId()
  const refs = useRef([])
  const at = options.findIndex((o) => o.value === value)
  const stop = Math.max(at, 0)

  // To the next card that can be picked, stepping over any that cannot.
  const onKeyDown = (e, i) => {
    const step = STEP[e.key]
    if (!step) return
    e.preventDefault()
    const n = options.length
    for (let k = 1; k < n; k++) {
      const next = (((i + step * k) % n) + n) % n
      if (options[next].disabled) continue
      refs.current[next]?.focus()
      onChange(options[next].value)
      return
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={['choices', className].filter(Boolean).join(' ')}
    >
      {options.map((o, i) => {
        const on = i === at
        return (
          <button
            key={String(o.value)}
            ref={(el) => { refs.current[i] = el }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-labelledby={`${id}-${i}-t`}
            aria-describedby={o.description ? `${id}-${i}-d` : undefined}
            tabIndex={i === stop ? 0 : -1}
            className={`choice${on ? ' on' : ''}${o.disabled ? ' unavailable' : ''}`}
            disabled={disabled || o.disabled}
            onClick={() => !on && onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {/* Spans throughout: a button may only hold phrasing content. */}
            <span className="choice-mark" aria-hidden="true"><i className="choice-dot" /></span>
            <span className="choice-title" id={`${id}-${i}-t`}>{o.label}</span>
            {o.description && (
              <span className="choice-desc" id={`${id}-${i}-d`}>
                {Array.isArray(o.description)
                  ? o.description.map((p) => <span key={p} className="choice-point">{p}</span>)
                  : o.description}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
