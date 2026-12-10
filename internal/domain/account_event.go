package domain

// KeyInfo is what a preflight learned about a credential.
type KeyInfo struct {
	CanRead     bool     `json:"can_read"`
	CanTrade    bool     `json:"can_trade"`
	CanWithdraw bool     `json:"can_withdraw"`
	Assets      []string `json:"assets,omitempty"`
	Note        string   `json:"note,omitempty"`

	// Address, AgentName and ExpiresMS describe a Hyperliquid key, which is an
	// agent the account's wallet approved: the account it signs for, the name
	// it was given, and when the venue stops accepting it, zero where it said
	// nothing.
	Address   string `json:"address,omitempty"`
	AgentName string `json:"agent_name,omitempty"`
	ExpiresMS int64  `json:"expires_ms,omitempty"`
}

// AccountEventKind tags what an account stream reported.
type AccountEventKind string

const (
	AccountOrder    AccountEventKind = "order"
	AccountFill     AccountEventKind = "fill"
	AccountPosition AccountEventKind = "position"
	AccountBalance  AccountEventKind = "balance"
	AccountState    AccountEventKind = "account"
	// AccountNotice is something the daemon did, or failed to do, on the
	// account's behalf that the person has to hear about: a bracket that could
	// not be placed when its entry filled is a position without a stop.
	AccountNotice AccountEventKind = "notice"
)

// Notice is a sentence for the person, raised by the daemon rather than the
// venue. Level is "error" or "info".
type Notice struct {
	Level  string `json:"level"`
	Title  string `json:"title"`
	Detail string `json:"detail,omitempty"`
	Symbol Symbol `json:"symbol,omitempty"`
}

// AccountSource is where a browser reads an account itself.
//
// Hyperliquid publishes every account to anyone who asks, and limits what it
// answers per IP. Read from the daemon, every user on the box shared one IP's
// allowance, ten streamed accounts and 1200 weight a minute; read from the
// browser, each person spends their own. The daemon still holds the key and
// sends every order; this is only where the figures come from.
type AccountSource struct {
	Venue Venue `json:"venue"`
	// Address is the account every read is made for, the master address the
	// API wallet signs on behalf of.
	Address string `json:"address"`
	// InfoURL is the REST endpoint for reads and WSURL the socket.
	InfoURL string `json:"info_url"`
	WSURL   string `json:"ws_url"`
	// Dexes is every exchange the account can hold positions on, "" first for
	// the main list. Each one's state and open orders are subscribed apart.
	Dexes []string `json:"dexes"`
}

// StreamState is how the private stream is doing.
//
// The terminal must be able to say "I have not heard from the exchange in 40 seconds"
// rather than showing a stale position as current. Requirement: confirmations
// come from the exchange, so the absence of the exchange is itself information.
type StreamState struct {
	Venue     Venue  `json:"venue"`
	Connected bool   `json:"connected"`
	Stale     bool   `json:"stale"`
	AgeMS     int64  `json:"age_ms"`
	Resyncs   int    `json:"resyncs"`
	Note      string `json:"note,omitempty"`
}

// AccountEvent is one thing the venue said about an account.
type AccountEvent struct {
	Kind     AccountEventKind `json:"kind"`
	Venue    Venue            `json:"venue"`
	Order    *Order           `json:"order,omitempty"`
	Fill     *Fill            `json:"fill,omitempty"`
	Position *Position        `json:"position,omitempty"`
	Balance  *VenueBalance    `json:"balance,omitempty"`
	State    *StreamState     `json:"state,omitempty"`
	Notice   *Notice          `json:"notice,omitempty"`
	AtMS     int64            `json:"at_ms"`
}
