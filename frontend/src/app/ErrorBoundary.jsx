import { Component } from 'react'

/**
 * The last thing standing between a render error and a black screen.
 *
 * On an ordinary web page a crashed component is an annoyance. Here it can
 * happen while a position is open, and a terminal that goes blank tells its
 * user nothing about what their money is doing, which is the moment they most
 * need to be told where to look instead.
 *
 * So this deliberately does not try to recover quietly. It says what broke, it
 * says the important thing, that orders and positions live at the exchange
 * and are unaffected by a browser that fell over, and it offers a reload.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    // Console rather than a reporting service: this project sends nothing about
    // its users anywhere, and a crash report is a description of what somebody
    // was trading.
    console.error('terminal crashed', error, info?.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    // For something beside the page rather than the page itself, where the
    // page going on without it is the right answer and a crash notice over a
    // working terminal would be the wrong one.
    if (this.props.quiet) return null

    return (
      <div className="crash">
        <h1>The Terminal Stopped Drawing</h1>
        <p>
          Something in this page failed to render. <strong>Your orders and
          positions are held by the exchange</strong> and are not affected by
          this. Nothing was cancelled and nothing was sent.
        </p>
        <p className="dim">
          If a position is open and this does not come back, act on it from the
          exchange&rsquo;s own app rather than waiting for this page.
        </p>
        <pre>{String(this.state.error?.message || this.state.error)}</pre>
        <button className="flat" onClick={() => window.location.reload()}>
          Reload the Terminal
        </button>
      </div>
    )
  }
}
