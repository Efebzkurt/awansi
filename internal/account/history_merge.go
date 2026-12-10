package account

import (
	"net/url"
	"sort"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// History across every connected venue, as one list.
//
// Each venue's archive pages its own rows newest first, and these interleave
// them: one page from each venue, merged by time, cut to the page size. What
// continues the list is a cursor per venue, each at the last row of that
// venue the page showed, so loading more neither repeats a row nor skips
// one. A venue whose rows have all been shown drops out of the cursor.

// mergedCursorPrefix marks a cursor that carries one cursor per venue.
const mergedCursorPrefix = "m:"

// MergeTradePages is one page of trades across venues. read is one venue's
// page after that venue's own cursor; cursor is what the last merged page
// handed back, empty for the first.
func MergeTradePages(venues []domain.Venue, cursor string, size int,
	read func(domain.Venue, string) (HistoryPage[domain.TradeRecord], error)) (HistoryPage[domain.TradeRecord], error) {
	return mergePages(venues, cursor, size, read,
		func(t domain.TradeRecord) store.HistoryCursor {
			return store.HistoryCursor{AtMS: t.AtMS, Symbol: t.Symbol, ID: t.ID}
		},
		func(t *domain.TradeRecord, v domain.Venue) { t.Venue = v })
}

// MergeOrderPages is MergeTradePages for orders, which page by creation time.
func MergeOrderPages(venues []domain.Venue, cursor string, size int,
	read func(domain.Venue, string) (HistoryPage[domain.OrderRecord], error)) (HistoryPage[domain.OrderRecord], error) {
	return mergePages(venues, cursor, size, read,
		func(o domain.OrderRecord) store.HistoryCursor {
			return store.HistoryCursor{AtMS: o.CreatedMS, Symbol: o.Symbol, ID: o.ID}
		},
		func(o *domain.OrderRecord, v domain.Venue) { o.Venue = v })
}

type venueRow[T any] struct {
	venue domain.Venue
	row   T
	key   store.HistoryCursor
}

func mergePages[T any](venues []domain.Venue, cursor string, size int,
	read func(domain.Venue, string) (HistoryPage[T], error),
	keyOf func(T) store.HistoryCursor, stamp func(*T, domain.Venue)) (HistoryPage[T], error) {

	out := HistoryPage[T]{Rows: []T{}, Notices: []Notice{}, Symbols: []domain.Symbol{}}

	// Which venues continue, and from where. The first page starts every
	// venue; a later one continues only those its cursor names.
	from := map[domain.Venue]string{}
	if cursor == "" {
		for _, v := range venues {
			from[v] = ""
		}
	} else {
		vals, err := url.ParseQuery(strings.TrimPrefix(cursor, mergedCursorPrefix))
		if err != nil || !strings.HasPrefix(cursor, mergedCursorPrefix) {
			return out, err
		}
		for _, v := range venues {
			if c, ok := vals[string(v)]; ok {
				from[v] = c[0]
			}
		}
	}

	pages := map[domain.Venue]HistoryPage[T]{}
	var all []venueRow[T]
	symbols := map[domain.Symbol]bool{}
	complete := cursor == ""
	var covered store.Interval
	for _, v := range venues {
		c, ok := from[v]
		if !ok {
			continue
		}
		p, err := read(v, c)
		if err != nil {
			// One venue that cannot be read does not take the others down.
			// Its cursor stays where it was, so the next page asks again.
			out.Notices = append(out.Notices, Notice{Code: NoticeReadFailed, Venue: v})
			pages[v] = HistoryPage[T]{Next: c}
			continue
		}
		pages[v] = p
		for _, n := range p.Notices {
			n.Venue = v
			out.Notices = append(out.Notices, n)
		}
		out.Pending = out.Pending || p.Pending
		for _, s := range p.Symbols {
			symbols[s] = true
		}
		// Complete only where every venue is: the latest of the starts and
		// the earliest of the ends.
		switch {
		case p.Covered == nil:
			complete = false
		case covered == (store.Interval{}):
			covered = *p.Covered
		default:
			if p.Covered.From > covered.From {
				covered.From = p.Covered.From
			}
			if p.Covered.To < covered.To {
				covered.To = p.Covered.To
			}
		}
		for _, r := range p.Rows {
			stamp(&r, v)
			all = append(all, venueRow[T]{venue: v, row: r, key: keyOf(r)})
		}
	}
	if complete && covered != (store.Interval{}) && covered.From <= covered.To {
		out.Covered = &covered
	}
	for s := range symbols {
		out.Symbols = append(out.Symbols, s)
	}
	sort.Slice(out.Symbols, func(i, j int) bool { return out.Symbols[i] < out.Symbols[j] })

	// Newest first, in the archive's own order, and then by venue so two rows
	// at the same moment always come out the same way round.
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i].key, all[j].key
		if a.AtMS != b.AtMS {
			return a.AtMS > b.AtMS
		}
		if a.Symbol != b.Symbol {
			return a.Symbol > b.Symbol
		}
		if a.ID != b.ID {
			return a.ID > b.ID
		}
		return all[i].venue < all[j].venue
	})
	if len(all) > size {
		all = all[:size]
	}

	// Where each venue continues: after the last of its rows this page
	// showed; from its own next page when it showed them all; nowhere when
	// it has no more.
	shown := map[domain.Venue]int{}
	last := map[domain.Venue]store.HistoryCursor{}
	for _, r := range all {
		out.Rows = append(out.Rows, r.row)
		shown[r.venue]++
		last[r.venue] = r.key
	}
	next := url.Values{}
	for v, p := range pages {
		switch {
		case shown[v] == len(p.Rows):
			if p.Next != "" {
				next.Set(string(v), p.Next)
			}
		case shown[v] == 0:
			next.Set(string(v), from[v])
		default:
			next.Set(string(v), formatCursor(last[v]))
		}
	}
	if len(next) > 0 {
		out.Next = mergedCursorPrefix + next.Encode()
	}
	return out, nil
}
