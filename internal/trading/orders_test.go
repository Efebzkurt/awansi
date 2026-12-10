package trading

import (
	"strings"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/store"
)

// The price an order is sized against has to be a claim about now.
//
// Every case here was a silent wrong answer before: a missing price read as
// zero and produced "no live price", which was right by accident, and a price
// from four minutes ago read as current, which was not right at all.
func TestFreshMark(t *testing.T) {
	now := time.Date(2026, 8, 24, 12, 0, 0, 0, time.UTC)
	at := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }

	cases := []struct {
		name  string
		print feed.Print
		ok    bool
		mark  domain.Funding
		want  float64
		bad   string
	}{
		{
			name:  "a recent print is the price",
			print: feed.Print{Price: 78_995, AtMS: at(time.Second)},
			ok:    true,
			want:  78_995,
		},
		{
			name:  "right on the limit is still current",
			print: feed.Print{Price: 100, AtMS: at(MarkMaxAge)},
			ok:    true,
			want:  100,
		},
		{
			name:  "a stale print is refused rather than used",
			print: feed.Print{Price: 100, AtMS: at(4 * time.Minute)},
			ok:    true,
			bad:   "ago",
		},
		// A quiet market. Hyperliquid XRP went 13 s without a trade in a two
		// minute sample while its mark arrived every 1.0 to 1.6 s, and every
		// order in such a gap was refused against a feed that was live.
		{
			name:  "a stale print with a fresh mark is sized at the mark",
			print: feed.Print{Price: 1.4990, AtMS: at(13 * time.Second)},
			ok:    true,
			mark:  domain.Funding{Mark: 1.4993, AtMS: at(time.Second)},
			want:  1.4993,
		},
		{
			name:  "a fresh print is still the price when there is a mark",
			print: feed.Print{Price: 1.4990, AtMS: at(time.Second)},
			ok:    true,
			mark:  domain.Funding{Mark: 1.4993, AtMS: at(time.Second)},
			want:  1.4990,
		},
		{
			name:  "a stale print and a stale mark are refused",
			print: feed.Print{Price: 100, AtMS: at(4 * time.Minute)},
			ok:    true,
			mark:  domain.Funding{Mark: 100, AtMS: at(4 * time.Minute)},
			bad:   "ago",
		},
		{
			name: "no print at all with a fresh mark is sized at the mark",
			ok:   false,
			mark: domain.Funding{Mark: 100, AtMS: at(time.Second)},
			want: 100,
		},
		{
			name:  "a mark with no price is not a witness",
			print: feed.Print{Price: 100, AtMS: at(4 * time.Minute)},
			ok:    true,
			mark:  domain.Funding{AtMS: at(time.Second)},
			bad:   "ago",
		},
		{
			name: "a market nothing is watching has no price",
			ok:   false,
			bad:  "no live price",
		},
		{
			name:  "a zero price is not a price",
			print: feed.Print{Price: 0, AtMS: at(time.Second)},
			ok:    true,
			bad:   "no live price",
		},
		{
			name:  "a price with no timestamp cannot be told from a stale one",
			print: feed.Print{Price: 100},
			ok:    true,
			bad:   "no time on it",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := FreshMark(c.print, c.ok, c.mark, domain.Hyperliquid, "BTCUSDT", now)
			if c.bad != "" {
				if err == nil {
					t.Fatalf("freshMark = %v, want an error mentioning %q", got, c.bad)
				}
				if !strings.Contains(err.Error(), c.bad) {
					t.Fatalf("error = %q, want it to mention %q", err, c.bad)
				}
				if got != 0 {
					t.Fatalf("a refused mark returned %v, want 0", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("freshMark: %v", err)
			}
			if got != c.want {
				t.Fatalf("freshMark = %v, want %v", got, c.want)
			}
		})
	}
}

// A leg is recorded under the client id it went out with. Hyperliquid's legs
// carry an id of their own, because the venue takes only hex, and a ledger
// row under the derived one could never be matched to the venue's order.
func TestLegIDIsTheOneSent(t *testing.T) {
	entry := "b38b1a778213f01caa615664a0aaad61"
	if got := legID(entry, domain.Order{Purpose: domain.PurposeSL, ClientOrderID: "0628b53caf767638543e64882669ff92"}); got != "0628b53caf767638543e64882669ff92" {
		t.Errorf("leg id %q, want the one it was sent with", got)
	}
	if got := legID(entry, domain.Order{Purpose: domain.PurposeSL}); got != legClientID(entry, domain.PurposeSL) {
		t.Errorf("leg id %q, want the one derived from the entry when it has none", got)
	}
}

// The venue's listing outranks a ledger row that closed in error. An order the
// ledger lost was found resting again on the venue, and could be cancelled but
// not moved: the amendment read the row, saw it cancelled, and refused.
func TestRestingNowTrustsTheVenueListing(t *testing.T) {
	row := store.OrderRow{VenueOrderID: "562708527419", ClientOrderID: "9de0", Status: domain.StatusCanceled}
	live := []domain.Order{{VenueOrderID: "562708527419", Status: domain.StatusOpen}}
	if !restingNow(row, live) {
		t.Error("an order the venue lists as open was not resting")
	}
	if restingNow(row, nil) {
		t.Error("a cancelled row the venue does not list was resting")
	}
	byCoid := []domain.Order{{VenueOrderID: "other", ClientOrderID: "9de0", Status: domain.StatusOpen}}
	if !restingNow(row, byCoid) {
		t.Error("the venue listing it by our client id was not enough")
	}
	open := store.OrderRow{VenueOrderID: "1", Status: domain.StatusOpen}
	if !restingNow(open, nil) {
		t.Error("an open row was not resting")
	}
}
