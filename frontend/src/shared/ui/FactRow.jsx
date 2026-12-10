/**
 * A label on the left, what it is on the right.
 *
 * Eight of these between the account menu and the exchanges dialog, each one
 * written as the same three lines:
 *
 *   <div className="acct-row">
 *     <span className="dim">Equity</span>
 *     <span>27.06 USDT</span>
 *   </div>
 *
 * Worth naming for two reasons beyond the typing. The label is always dim and
 * the value never is, which is the rule that makes these read as facts rather
 * than as sentences, and it was being restated by hand every time. And the
 * value half is not always a value: on two of them it is a button, because the
 * fact is missing and the row is the way to go and get it. A component keeps
 * the shape identical whichever it is, where three hand-written lines drift
 * the moment somebody puts a control in one.
 *
 * The class stays `acct-row`, which is where it was born. Renaming it would be
 * a diff across two stylesheets for no reading anybody gets.
 */
export default function FactRow({ label, children, className = '' }) {
  return (
    <div className={`acct-row${className ? ` ${className}` : ''}`}>
      <span className="dim">{label}</span>
      {children}
    </div>
  )
}
