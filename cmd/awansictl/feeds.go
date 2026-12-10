package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"sort"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/feed"
)

// probeSymbol is each venue's own BTC perpetual. Hyperliquid settles in USDC
// and lists no BTCUSDT, so asking it for one is a refusal, not a probe.
func probeSymbol(v domain.Venue) domain.Symbol {
	if v == domain.Hyperliquid {
		return "BTCUSDC"
	}
	return "BTCUSDT"
}

// probeFeeds opens one live feed per live venue for BTC and reports what
// arrived.
//
// The venues' public streams are the one part of this project that cannot be
// tested from captured bytes alone, because what is under test is whether the
// subscription was accepted and whether the book stays in sync over time.
//
// Every venue the daemon would serve, so AWANSI_VENUES picks what is probed.
func probeFeeds(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	markets := venues.All()
	reg := feed.NewRegistry(ctx, markets, log)

	var vs []domain.Venue
	for v := range markets {
		vs = append(vs, v)
	}
	sort.Slice(vs, func(i, j int) bool { return vs[i] < vs[j] })

	done := make(chan string, len(vs))
	opened := 0
	for _, v := range vs {
		sym := probeSymbol(v)
		f, rel, err := reg.Acquire(feed.Key{Venue: v, Symbol: sym})
		if err != nil {
			fmt.Printf("%-11s ACQUIRE FAILED: %v\n", v, err)
			continue
		}
		defer rel()
		opened++

		go func(v domain.Venue, f *feed.Feed) {
			ch, stop := f.Subscribe(128)
			defer stop()

			var candles, books, quotes int
			deadline := time.After(14 * time.Second)
			for {
				select {
				case u := <-ch:
					switch u.Kind {
					case "candle":
						candles++
					case "book":
						books++
					case "quote":
						quotes++
					}
				case <-deadline:
					snap := f.Snapshot(domain.I1m)
					st := snap.Status
					topBid, topAsk := 0.0, 0.0
					if len(snap.Bids) > 0 {
						topBid = snap.Bids[0].Price
					}
					if len(snap.Asks) > 0 {
						topAsk = snap.Asks[0].Price
					}
					funding := "-"
					if fr := snap.Funding; fr != nil {
						funding = fmt.Sprintf("%.6f/%gh", fr.Rate, fr.IntervalH)
					}
					done <- fmt.Sprintf(
						"%-11s %-8s conn=%-5v ready=%-5v resyncs=%-3d note=%-13q "+
							"bids=%-4d asks=%-4d top=%.1f/%.1f candles=%-4d books=%-4d quotes=%-4d funding=%s",
						v, probeSymbol(v), st.Connected, st.BookReady, st.Resyncs, st.Note,
						len(snap.Bids), len(snap.Asks), topBid, topAsk,
						candles, books, quotes, funding)
					return
				}
			}
		}(v, f)
	}

	for i := 0; i < opened; i++ {
		select {
		case line := <-done:
			fmt.Println(line)
		case <-time.After(25 * time.Second):
			return fmt.Errorf("timed out waiting for a venue")
		}
	}
	return nil
}
