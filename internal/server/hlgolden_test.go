package server

import (
	"bufio"
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// The browser reads its Hyperliquid account itself now, with a port of
// hyperliquid.DecodeAccount, see frontend/src/features/account/hyperliquid.
// This writes what the Go reading makes of every captured frame, in the shapes
// the daemon used to send, and frontend/test/hl-golden.test.js reads the same
// frames with the port and must arrive at exactly this. A change to either
// reading that the other does not share fails one of the two.
//
// Run with -update after changing the Go reading on purpose:
//
//	go test ./internal/server -run TestHyperliquidGolden -update

var updateGolden = flag.Bool("update", false, "rewrite golden files")

const (
	goldenFrames = "hyperliquid__account_frames.jsonl"
	goldenOut    = "hyperliquid__account_golden.json"
	// goldenSpot is the spot USDC the unified readings are made with.
	goldenSpot = 7.152964
)

type goldenFrame struct {
	Error          bool                 `json:"error,omitempty"`
	Ack            bool                 `json:"ack,omitempty"`
	Snapshot       bool                 `json:"snapshot,omitempty"`
	Changed        bool                 `json:"changed,omitempty"`
	Dex            string               `json:"dex"`
	Fills          []domain.Fill        `json:"fills"`
	Orders         []wireOrder          `json:"orders"`
	OpenOrdersSeen bool                 `json:"open_orders_seen,omitempty"`
	OpenOrders     []wireOrder          `json:"open_orders"`
	SpotSeen       bool                 `json:"spot_seen,omitempty"`
	SpotUSDC       float64              `json:"spot_usdc,omitempty"`
	Positions      []domain.Position    `json:"positions"`
	Plain          *domain.VenueBalance `json:"plain,omitempty"`
	Manual         *domain.VenueBalance `json:"manual,omitempty"`
	Unified        *domain.VenueBalance `json:"unified,omitempty"`
}

type golden struct {
	Frames []goldenFrame `json:"frames"`
	// Both exchanges' states read together: the main list's long and xyz's
	// short, the headline a two-exchange account shows.
	Combined struct {
		Manual  domain.VenueBalance `json:"manual"`
		Unified domain.VenueBalance `json:"unified"`
	} `json:"combined"`
}

func TestHyperliquidGolden(t *testing.T) {
	dir := filepath.Join("..", "exchange", "testdata")
	f, err := os.Open(filepath.Join(dir, goldenFrames))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()

	var out golden
	states := map[string]hyperliquid.State{}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 1<<20), 16<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		fr, err := hyperliquid.DecodeAccount([]byte(line))
		g := goldenFrame{Fills: []domain.Fill{}, Orders: []wireOrder{}, OpenOrders: []wireOrder{},
			Positions: []domain.Position{}}
		if err != nil {
			g.Error = true
			out.Frames = append(out.Frames, g)
			continue
		}
		g.Ack, g.Snapshot, g.Changed, g.Dex = fr.Ack, fr.Snapshot, fr.Changed, fr.Dex
		g.Fills = append(g.Fills, fr.Fills...)
		for _, o := range fr.Orders {
			g.Orders = append(g.Orders, toWireOrder(o))
		}
		g.OpenOrdersSeen = fr.OpenOrdersSeen
		for _, o := range fr.OpenOrders {
			g.OpenOrders = append(g.OpenOrders, toWireOrder(o))
		}
		g.SpotSeen, g.SpotUSDC = fr.SpotSeen, fr.SpotUSDC
		if st := fr.State; st != nil {
			g.Positions = append(g.Positions, st.Positions()...)
			plain := st.Balance()
			manual := hyperliquid.HeadlineAll(map[string]hyperliquid.State{fr.Dex: *st}, 0, false)
			unified := hyperliquid.HeadlineAll(map[string]hyperliquid.State{fr.Dex: *st}, goldenSpot, true)
			g.Plain, g.Manual, g.Unified = &plain, &manual, &unified
			if len(st.AssetPositions) > 0 {
				states[fr.Dex] = *st
			}
		}
		out.Frames = append(out.Frames, g)
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	if len(states) != 2 {
		t.Fatalf("the fixture has positions on %d exchanges, want the main list and xyz", len(states))
	}
	out.Combined.Manual = hyperliquid.HeadlineAll(states, 0, false)
	out.Combined.Unified = hyperliquid.HeadlineAll(states, goldenSpot, true)

	got, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')
	path := filepath.Join(dir, goldenOut)
	if *updateGolden {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v; run with -update to write it", err)
	}
	if !bytes.Equal(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n")), got) {
		t.Errorf("the Go reading of %s no longer matches %s; if that is on purpose, run with -update "+
			"and make the browser's reading agree", goldenFrames, goldenOut)
	}
}
