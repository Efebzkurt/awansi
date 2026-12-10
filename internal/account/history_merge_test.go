package account

import (
	"fmt"
	"sort"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// archiveOf pages one venue's trades the way the archive does: newest first,
// after a cursor, a page at a time with a cursor to the next.
func archiveOf(rows []domain.TradeRecord, size int) func(string) (HistoryPage[domain.TradeRecord], error) {
	sort.Slice(rows, func(i, j int) bool { return tradeKeyAfter(tradeKey(rows[i]), tradeKey(rows[j])) })
	return func(cursor string) (HistoryPage[domain.TradeRecord], error) {
		after, err := parseCursor(cursor)
		if err != nil {
			return HistoryPage[domain.TradeRecord]{}, err
		}
		var out []domain.TradeRecord
		for _, r := range rows {
			if cursor != "" && !tradeKeyAfter(after, tradeKey(r)) {
				continue
			}
			out = append(out, r)
		}
		page := HistoryPage[domain.TradeRecord]{Rows: []domain.TradeRecord{}, Notices: []Notice{}}
		if len(out) > size {
			out = out[:size]
			last := out[len(out)-1]
			page.Next = formatCursor(store.HistoryCursor{AtMS: last.AtMS, Symbol: last.Symbol, ID: last.ID})
		}
		page.Rows = append(page.Rows, out...)
		return page, nil
	}
}

func tradeKey(t domain.TradeRecord) store.HistoryCursor {
	return store.HistoryCursor{AtMS: t.AtMS, Symbol: t.Symbol, ID: t.ID}
}

// tradeKeyAfter reports whether b comes after a in newest-first order.
func tradeKeyAfter(a, b store.HistoryCursor) bool {
	if a.AtMS != b.AtMS {
		return b.AtMS < a.AtMS
	}
	if a.Symbol != b.Symbol {
		return b.Symbol < a.Symbol
	}
	return b.ID < a.ID
}

func trades(sym string, ats ...int64) []domain.TradeRecord {
	out := make([]domain.TradeRecord, 0, len(ats))
	for _, at := range ats {
		out = append(out, domain.TradeRecord{ID: fmt.Sprint(at), Symbol: domain.Symbol(sym), AtMS: at})
	}
	return out
}

// The merge is written for any number of venues, and is tested with two that
// do not exist so the interleaving has something to do.
const (
	venueA domain.Venue = "a"
	venueB domain.Venue = "b"
)

// Trade History covers every connected venue in one list, newest first. Each
// row says which venue it is from, and loading more continues every venue
// from where it left off, so no row is shown twice or skipped.
func TestHistoryAcrossVenuesIsOneList(t *testing.T) {
	const size = 3
	readers := map[domain.Venue]func(string) (HistoryPage[domain.TradeRecord], error){
		venueA: archiveOf(trades("XRPUSDC", 100, 70, 60, 20, 10), size),
		venueB: archiveOf(trades("ETHUSDC", 90, 80, 50, 40, 30), size),
	}
	venues := []domain.Venue{venueA, venueB}
	read := func(v domain.Venue, c string) (HistoryPage[domain.TradeRecord], error) { return readers[v](c) }

	var got []string
	cursor, pages := "", 0
	for {
		page, err := MergeTradePages(venues, cursor, size, read)
		if err != nil {
			t.Fatal(err)
		}
		pages++
		for _, r := range page.Rows {
			got = append(got, fmt.Sprintf("%s:%d", r.Venue, r.AtMS))
		}
		if page.Next == "" || pages > 10 {
			break
		}
		cursor = page.Next
	}
	want := []string{
		"a:100", "b:90", "b:80", "a:70", "a:60",
		"b:50", "b:40", "b:30", "a:20", "a:10",
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("rows\n got %v\nwant %v", got, want)
	}
}

// What each venue says about its history is said with its name on it, and
// the merged list is complete only where every venue's is.
func TestHistoryAcrossVenuesKeepsWhatEachVenueSays(t *testing.T) {
	read := func(v domain.Venue, _ string) (HistoryPage[domain.TradeRecord], error) {
		p := HistoryPage[domain.TradeRecord]{Rows: []domain.TradeRecord{}, Notices: []Notice{}}
		switch v {
		case venueA:
			p.Covered = &store.Interval{From: 100, To: 900}
			p.Symbols = []domain.Symbol{"XRPUSDT"}
		case venueB:
			p.Covered = &store.Interval{From: 200, To: 800}
			p.Symbols = []domain.Symbol{"XRPUSDC", "XRPUSDT"}
			p.Notices = []Notice{{Code: NoticeReading}}
			p.Pending = true
		}
		return p, nil
	}
	page, err := MergeTradePages([]domain.Venue{venueA, venueB}, "", 3, read)
	if err != nil {
		t.Fatal(err)
	}
	if page.Covered == nil || page.Covered.From != 200 || page.Covered.To != 800 {
		t.Errorf("covered %+v, want 200 to 800, where both are complete", page.Covered)
	}
	if len(page.Notices) != 1 || page.Notices[0].Venue != venueB {
		t.Errorf("notices %+v, want the second venue's, named", page.Notices)
	}
	if !page.Pending {
		t.Error("one venue still reading, and the list does not say a newer read is coming")
	}
	if fmt.Sprint(page.Symbols) != "[XRPUSDC XRPUSDT]" {
		t.Errorf("markets %v, want both venues' once each", page.Symbols)
	}
}
