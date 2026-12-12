# Project conventions

## Drive the real thing before calling it done

Every change that reaches the screen gets driven in a real browser, with
Claude in Chrome, once the suite is green: new features, UI and styling
changes, copy, anything a person can see or press. Do it without being asked,
as part of the change rather than a step after it. A passing suite says the pure parts
agree with what was expected of them. It does not say the control is reachable,
that the press reaches the daemon, or that the venue accepts what the daemon
sends.

The path is `deploy/dev.sh` and `npm --prefix frontend run dev` (or
`./deploy/up.sh` for both), which runs on the Windows app's own database and
settings, the real account, so what happens there is what happens in the app.
The app and the dev daemon both want port 8787: quit the app from its tray
first (`bin/Awansi.exe --quit`), and start it again when done. Go through what somebody would actually do: find the control, press it,
read the answer, and then check the same fact somewhere the browser did not
draw it, the daemon's log, the exchange's own app, the ledger.

Get there yourself. If the servers are down, start them with `./deploy/up.sh`.
No Docker is involved.
Only when the Chrome extension is not connected, ask for it to be connected,
then carry on once it is. Finish with a zoomed screenshot of what changed,
saved to disk, so the result can be seen without opening the app.

What this finds is the half the suite cannot reach: a control nothing routes to,
a request the venue rejects on a path every test mocks out, a figure that is
right in the reducer and wrong on screen, an estimate that turns out to match
the exchange's own or to miss it.

Leave the account as you found it: close what you opened, put settings back,
and say in the write-up what was sent to the exchange and what it cost.

## Build every screen from the shared widgets

A control or surface that appears in more than one place is written once:
the component in `frontend/src/shared/ui/`, its styles in
`frontend/src/styles/widgets/` (one file per widget, imported through
`styles/widgets.css`, which loads ahead of every feature's stylesheet). A
page uses the widget and adjusts it with a class of its own, for size or
position, and never copies its markup or its rules.

Before writing a dialog, a button, a field, a menu, a row of choices, a
period stepper or any other control, look in `shared/ui` and
`styles/widgets` first. What is there now:

- `Dialog` (scrim, panel, head with title, scope tag and close, `actions` for
  icons left of the close; `skin="ticket"` for the ticket's surface), with
  `.dlg-btn`, `.dlg-actions`, `.dlg-note`, `.dlg-warn`, and `.dlg-primary` for the solid white button that sends or
  keeps (Confirm, Done, Save), on any panel; `ConfirmDialog` on top of it
- `TextField`, for every box a value is typed into: the look is the widget's
  (`widgets/field.css`), the size is the caller's class; `AmountField` on top
  of it for a figure in a currency (the box and its unit after it: the
  ticket's size and price, the target and stop, the position's margin);
  `HexField` on top of it for a colour typed as a code (under a colour
  grid, in the picker its plus opens)
- `Button`, `GlassButton`, `IconButton`, `Toggle` (the `.tf` shape)
- `ResetButton` (back to the defaults, as an icon in a panel's head: a
  dialog's `actions`, a floating panel's heading)
- `Tabs` (a row of tabs on a rule, the lit one underlined: the blotter's
  Positions and Open Orders, the ticket's Limit and Market)
- `Segmented` (1D 1W 1M, Week Month Year) and `PeriodNav` (a period's name
  between a step back and a step on, with room at its end for a total)
- `StopTrack` (a slider with its stops' values under the line, and marks on
  it unless `marks={false}`: the leverage dialog's 1x to 40x, the ticket's
  size line at `small`, 0% to 100%)
- `WidgetFrame` (a terminal widget: the tab with its name, its own controls,
  full screen and close, and the body under it)
- `FloatPanel` (a panel fixed to the window and hung off the button that
  opened it, `side="right"` or `"below"`; the colour panels open on it)
- `SelectButton` (a value and a caret; `Picker` draws its button with it,
  and so does any select whose list is not a Picker's, like the book's pair).
  `.sel-btn` is the boxed select look; `Picker` options may carry a `group`
  (headed through `groupLabels`, `.pick-head`, ruled where it changes) and a
  `button` text that says more than the row
- `Checkbox` (a tick box with its words, the ticket's TP/SL) and `CheckMark`
  (the box alone, for a row that is its own button, the indicator list's)
- `Picker`, `Choices`, `Scrim`, `Tip`, `FactRow`, `CoinIcon`. A `Picker`
  option may carry a `tip`, shown beside its row on hover
- `shared/lib/dismiss.js` (`useEscape`, `useClickOutside`, which takes one
  ref or several) and `shared/lib/place.js` (`fit`, `besideBox`,
  `belowOrAbove`, where a fixed popover goes so it stays on screen)
- classes: `.skin` (`widgets/skin.css`) for a surface drawn in the fixed
  palette rather than the reader's own colours, the share card and the
  account menu; `.pop-surface` for any menu or popover (`.pop-raised` for one a
  shade lighter, opened over another), `.menu-opt` for a row
  of one, `.col-grip` for the edge a column is dragged wider by, `.form-stack`,
  `.form-error`, `.link-btn`, `.fact-grid`

When two places need the same thing and no widget exists, make the widget
and move the first copy onto it in the same change. When a place needs
something nearly the same, use the widget and add a prop, rather than
writing a variant beside it.

Name a widget's classes for what the thing is, never for the feature it was
first written in. A class named after one feature and used by another
(`ind-close` on the margin dialog, `cal-recap` once the recap left the
calendar) means it is a widget that has not been moved yet: move it, and
rename it as it goes.

## Keep the codebase documentation true

`docs/codebase.md` is how a new developer learns this codebase. When a
change touches something it describes, update it in the same change, so the
guide and the code never disagree.

The Markdown is the source. The maintainer keeps a readable copy as the
artifact at https://claude.ai/artifact/5adXxjxpiyyrrSbvKjZHeT: in the
maintainer's sessions, after editing the file, rebuild the page with
`node docs/page/build.mjs` (it writes the gitignored
`docs/page/codebase.html`) and republish that file to the same link. Never
publish it as a new artifact: the link is bookmarked. Anyone else only edits
the Markdown.

It concerns the guide when the change:

- adds, removes, renames or moves a package, binary or top-level folder
  (the rings, the folder map, the "why its own package" table)
- changes the order path it traces: `POST /api/orders` through
  `server/orders.go`, `trading/place.go`, `trade/validate.go`,
  `store/orders.go`, `refusal`, and the reconciler
- changes routing, middleware, the route groups, or how the user reaches the
  request context
- adds or removes an `awansictl` command, a run mode, a migration count it
  quotes, or a direct dependency in `go.mod`
- renames or removes a function, file or test the guide names, or moves one
  of its `file:line` references far enough that the line no longer points at
  what the sentence says

It does not concern the guide when the change is a bug fix, styling, copy, a
new indicator, a frontend feature, or anything else the guide never mentions.
Most changes are these, and the guide stays as it is.

To find what the guide cites in the files you touched:

```sh
grep -n "orders.go\|place.go" docs/codebase.md
```

## Never write em dashes or `--`

No em dash (`—`), no en dash (`–`), and no double hyphen (`--`), anywhere.

This covers everything, not just what a user reads:

- UI strings, toasts, notices, aria labels, JSX prose, landing and legal copy
- Go code comments, JS and JSX comments, CSS comments
- Commit messages, PR descriptions, and replies in the terminal
- Log lines, test failure messages, and the `awansictl` developer CLI
- Empty figure placeholders, which are a single `-` via `fmt` in
  `frontend/src/shared/lib/format.js`

Use a colon, a semicolon, a comma, a full stop, or split the sentence. A pair
of clauses that wants an em dash almost always reads better as two sentences.

**The one exception is syntax, where `--` is not punctuation:** SQL line
comments (`internal/store/orders.go`), and command line flags (`--recurse`,
`go test --run`). Those stay.

To check your own work before finishing:

```sh
grep -rnP "\s--\s|—|–" --include=*.go --include=*.js --include=*.jsx --include=*.css .
```

Also check for mojibake after writing any non-ASCII through a shell heredoc,
which has arrived corrupted before (`×` became `Ã—`):

```sh
grep -rnP "[^\x00-\x7F]" frontend/src internal
```

Where a typographic character is genuinely wanted in JSX, use a JS escape
(`{'×'}`) rather than the literal.
