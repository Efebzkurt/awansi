// The strip across the top of a phone.
//
// The desk's header is three groups across a thousand pixels: the mark and the
// shortcuts, the arm hint in the middle, and the account on the right. A phone
// has room for the mark, the
// connection when it is in trouble, the balance and the avatar, so that is what
// is here. The rest moves into the avatar's menu, which is where an account's
// own actions belong anyway, and the arm hint goes altogether: it explains keys
// a phone does not have, and the chart's own strip says what to press.

import Account from '../auth/Account.jsx'
import Balance from '../account/Balance.jsx'
import { Status } from '../../app/TerminalHeader.jsx'
import logo from '../../assets/awansi-logo.png'
import { href, go, PAGES } from '../../app/router.js'

export default function PhoneHeader({
  me,
  account, online, silentMs, worstStatus,
  setConnectVenue, setShowExchanges,
  balanceDetails,
  view = 'terminal', onBack,
}) {
  return (
    <header className="bar head ph-head">
      <a
        className="hd-brand ph-brand"
        href={href(PAGES.terminal)}
        onClick={(e) => { e.preventDefault(); onBack?.() }}
      >
        <img className="brand" src={logo} alt="Awansi" />
      </a>
      <Status online={online} silentMs={silentMs} status={worstStatus} />
      <div className="ph-right">
        <Balance
          balances={account.balances}
          total={account.total}
          apart={account.apart}
          under={balanceDetails}
          venue={account.venue}
          streams={account.streams}
          stale={account.stale}
          connected={account.connectedVenues.length}
          onRefresh={account.refreshBalances}
          onSelect={account.setVenue}
        />
        <Account
          me={me}
          venue={account.venue}
          connected={account.connectedVenues.length > 0}
          address={account.connections?.find((c) => c.venue === 'hyperliquid')?.permissions?.address}
          onConnect={() => { setConnectVenue(account.venue); setShowExchanges(true) }}
          extra={(close) => (
            <div className="ph-acct-rows">
              {view === 'profile' ? (
                <button type="button" className="line-btn ph-acct-row" onClick={() => { close(); onBack?.() }}>
                  Back to Trading
                </button>
              ) : (
                <button type="button" className="line-btn ph-acct-row" onClick={() => { close(); go(PAGES.profile) }}>
                  Profile
                </button>
              )}
            </div>
          )}
        />
      </div>
    </header>
  )
}
