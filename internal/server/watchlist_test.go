package server

import (
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/coingecko"
)

func inst(symbol, base, quote string) domain.Instrument {
	return domain.Instrument{Symbol: domain.Symbol(symbol), Base: base, Quote: quote}
}

// Which of an asset's contracts a first-run watchlist gets.
//
// This used to be "whichever sorts first", justified by exchangeInfo arriving
// in symbol order with the plain contract ahead of the multiplied one. BTCUSDC
// sorts ahead of BTCUSDT, so the rule quietly started seeding the thinner book
// on every row the day USDC perpetuals joined the list. Turnover is the rule
// that stays true: the contract that trades an asset is the one being traded.
func TestSeedPrefersTheContractThatActuallyTrades(t *testing.T) {
	usdt := inst("BTCUSDT", "BTC", "USDT")
	usdc := inst("BTCUSDC", "BTC", "USDC")

	vol := map[domain.Symbol]float64{"BTCUSDT": 9_000_000_000, "BTCUSDC": 40_000_000}

	if !preferContract(usdt, usdc, vol) {
		t.Error("the deeper contract did not displace the thinner one")
	}
	if preferContract(usdc, usdt, vol) {
		t.Error("the thinner contract displaced the deeper one")
	}

	// And the other way round, so this is turnover and not a USDT rule wearing
	// turnover's clothes. A venue where the USDC book were the deep one should
	// seed the USDC contract.
	flipped := map[domain.Symbol]float64{"BTCUSDT": 1_000, "BTCUSDC": 500_000}
	if !preferContract(usdc, usdt, flipped) {
		t.Error("turnover was ignored when it pointed away from USDT")
	}
}

// With no turnover to go on the answer still has to be the same every time.
//
// The ticker fetch is best effort, and a seed that came out of map iteration
// order would hand two page loads two different watchlists.
func TestSeedFallsBackToUSDTWithoutTurnover(t *testing.T) {
	none := map[domain.Symbol]float64{}

	if !preferContract(inst("BTCUSDT", "BTC", "USDT"), inst("BTCUSDC", "BTC", "USDC"), none) {
		t.Error("USDT did not win the tie")
	}
	if preferContract(inst("BTCUSDC", "BTC", "USDC"), inst("BTCUSDT", "BTC", "USDT"), none) {
		t.Error("USDC won a tie against USDT")
	}

	// The multiplied-contract case the old rule was written for, which turnover
	// normally answers and the tie-break has to answer too: 1000PEPEUSDT and
	// PEPEUSDT would both reduce to PEPE, and the plain one is the answer.
	plain := inst("PEPEUSDT", "PEPE", "USDT")
	mult := inst("1000PEPEUSDT", "1000PEPE", "USDT")
	if !preferContract(plain, mult, none) {
		t.Error("the multiplied contract was preferred to the plain one")
	}
}

// xyz's gold is not the GOLD coin. Matched against the market cap ranking by
// ticker it would have been seeded as one; builder markets are added by
// symbol only, from seedLead.
func TestSeedNeverTakesABuilderMarketForACoin(t *testing.T) {
	gold := inst("XYZ:GOLDUSDC", "GOLD", "USDC")
	gold.Dex, gold.Name = "xyz", "Gold"
	tsla := inst("XYZ:TSLAUSDC", "TSLA", "USDC")
	tsla.Dex, tsla.Name = "xyz", "Tesla"
	list := []domain.Instrument{inst("BTCUSDC", "BTC", "USDC"), gold, tsla}

	coins := coinContracts(list, nil)
	if _, ok := coins["GOLD"]; ok {
		t.Error("xyz:GOLD is offered as the GOLD coin")
	}
	if coins["BTC"] != "BTCUSDC" {
		t.Errorf("BTC maps to %q", coins["BTC"])
	}

	// A GOLD coin high in the ranking still does not bring in xyz's gold as a
	// coin row: gold is there once, as the builder market, under its name.
	ranked := []coingecko.Coin{{Symbol: "btc", Name: "Bitcoin", Rank: 1}, {Symbol: "gold", Name: "Gold Token", Rank: 2}}
	rows := seedRows(list, coins, ranked)
	got := symbols(rows)
	if want := "BTCUSDC XYZ:GOLDUSDC"; got != want {
		t.Fatalf("seed %q, want %q", got, want)
	}
	if rows[1].Name != "Gold" {
		t.Errorf("gold is named %q, want the market's own name", rows[1].Name)
	}
}

// A new watchlist opens on bitcoin, the S&P 500, gold and HYPE, in that
// order, then the top coins by market cap, twenty rows in all, none twice and
// none pegged.
func TestSeedOpensWithBitcoinIndexGoldAndHype(t *testing.T) {
	sp := inst("XYZ:SP500USDC", "SP500", "USDC")
	sp.Dex, sp.Name = "xyz", "S&P 500"
	gold := inst("XYZ:GOLDUSDC", "GOLD", "USDC")
	gold.Dex, gold.Name = "xyz", "Gold"
	tsla := inst("XYZ:TSLAUSDC", "TSLA", "USDC")
	tsla.Dex = "xyz"
	list := []domain.Instrument{sp, gold, tsla}
	var ranked []coingecko.Coin
	for i, a := range []string{
		"btc", "eth", "usdt", "xrp", "bnb", "sol", "usdc", "doge", "trx", "ada", "hype",
		"link", "avax", "xlm", "sui", "hbar", "bch", "ton", "ltc", "dot", "uni", "near", "aave", "pepe",
	} {
		ranked = append(ranked, coingecko.Coin{Symbol: a, Rank: i + 1})
		list = append(list, inst(strings.ToUpper(a)+"USDC", strings.ToUpper(a), "USDC"))
	}

	rows := seedRows(list, coinContracts(list, nil), ranked)
	if len(rows) != seedSize {
		t.Fatalf("%d rows, want %d: %s", len(rows), seedSize, symbols(rows))
	}
	got := symbols(rows[:6])
	if want := "BTCUSDC XYZ:SP500USDC XYZ:GOLDUSDC HYPEUSDC ETHUSDC XRPUSDC"; got != want {
		t.Errorf("the list opens %q, want %q", got, want)
	}
	seen := map[string]bool{}
	for _, r := range rows {
		if seen[r.Symbol] {
			t.Errorf("%s is in the list twice", r.Symbol)
		}
		seen[r.Symbol] = true
		if r.Base == "USDT" || r.Base == "USDC" {
			t.Errorf("pegged %s was seeded", r.Base)
		}
	}
	if seen["XYZ:TSLAUSDC"] {
		t.Error("a builder market outside seedLead was seeded")
	}
}

// Without CoinGecko the written-down list ranks the coins, and the lead still
// comes first.
func TestSeedLeadsTheSameWithoutTheRanking(t *testing.T) {
	list := []domain.Instrument{inst("BTCUSDC", "BTC", "USDC"), inst("ETHUSDC", "ETH", "USDC"), inst("HYPEUSDC", "HYPE", "USDC")}
	got := symbols(seedRows(list, coinContracts(list, nil), fallbackCoins()))
	if want := "BTCUSDC HYPEUSDC ETHUSDC"; got != want {
		t.Errorf("seed %q, want %q", got, want)
	}
}

func symbols(rows []SeedRow) string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = r.Symbol
	}
	return strings.Join(out, " ")
}

// The live rows land on the venue's own day move.
//
// The venue's move is mark minus prevDayPx, while the row's price is the live
// mid. The open is taken as Last minus Change, so it carries the mark to mid
// gap, and a row priced at the snapshot's mid reads the venue's figure, not
// the mid's. BTC on 2026-12-07: the app said +3,024, the mid gave +3,026.5.
func TestTheLiveRowsReadTheVenuesDayMove(t *testing.T) {
	s := &Server{opens: map[domain.Venue]map[domain.Symbol]float64{}}
	s.deriveOpens("hyperliquid", []domain.Ticker{{Symbol: "BTCUSDC", Last: 47864.5, Change: 3024}})
	open := s.opens["hyperliquid"]["BTCUSDC"]
	if got := 47864.5 - open; got != 3024 {
		t.Errorf("a row at the mid reads %v, want the venue's +3024", got)
	}
}
