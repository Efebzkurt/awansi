package trading

import (
	"context"
	"errors"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
)

// stubTrader answers Markets and panics on anything else, which is the point:
// a lookup that reached further than the market list would show up here.
type stubTrader struct {
	Trader
	markets    map[domain.Symbol]domain.Instrument
	marketsErr error
}

func (s stubTrader) Markets(context.Context) (map[domain.Symbol]domain.Instrument, error) {
	return s.markets, s.marketsErr
}

type stubAccount struct {
	Account
	t Trader
}

func (s stubAccount) Trader() Trader { return s.t }

// The two lookups the order path shares, and the reasons they carry.
func TestTheSharedLookupsCarryTheirOwnReasons(t *testing.T) {
	s := New(nil, nil, nil)
	listed := map[domain.Symbol]domain.Instrument{"BTCUSDT": {Symbol: "BTCUSDT", MinNotional: 5}}

	kindOf := func(err error) refusal.Kind {
		var ref refusal.Error
		if !errors.As(err, &ref) {
			return 0
		}
		return ref.Kind
	}

	t.Run("a venue that will not list its markets is the venue's failure", func(t *testing.T) {
		acct := stubAccount{t: stubTrader{marketsErr: errors.New("hyperliquid did not answer")}}
		_, err := s.instrumentFor(context.Background(), acct, domain.Hyperliquid, "BTCUSDT")
		if kindOf(err) != refusal.Upstream {
			t.Errorf("err = %v, want an Upstream refusal", err)
		}
	})

	t.Run("a symbol it does not list is an invalid request", func(t *testing.T) {
		acct := stubAccount{t: stubTrader{markets: listed}}
		_, err := s.instrumentFor(context.Background(), acct, domain.Hyperliquid, "NOTACOIN")
		if kindOf(err) != refusal.Invalid {
			t.Errorf("err = %v, want an Invalid refusal", err)
		}
	})

	t.Run("no live price is a conflict with the world", func(t *testing.T) {
		s.Mark = func(domain.Venue, domain.Symbol) (float64, error) {
			return 0, errors.New("there is no live price yet")
		}
		_, err := s.markFor(domain.Hyperliquid, "BTCUSDT")
		if kindOf(err) != refusal.Conflict {
			t.Errorf("err = %v, want a Conflict refusal", err)
		}
	})

	t.Run("no account behind the service is an invalid request", func(t *testing.T) {
		_, release, err := s.Open([16]byte{1}, domain.Hyperliquid)
		release()
		if kindOf(err) != refusal.Invalid {
			t.Errorf("err = %v, want an Invalid refusal", err)
		}
	})
}
