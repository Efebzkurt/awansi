package account

import (
	"reflect"
	"sort"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Where one unnarrowed listing is the whole account, it is the one question
// asked, and it speaks for every market in it as well as every market this
// account had a reason to ask about. On Hyperliquid, asking market by market
// missed a limit placed in the venue's own app, or one the ledger had lost,
// for as long as nothing here mentioned its market.
func TestOneListingCoversTheWholeAccount(t *testing.T) {
	interest := []domain.Symbol{"XRPUSDC"}
	if got := listingQuestions(true, interest); !reflect.DeepEqual(got, []domain.Symbol{""}) {
		t.Errorf("whole account: questions %v, want the one unnarrowed listing", got)
	}
	if got := listingQuestions(false, interest); !reflect.DeepEqual(got, interest) {
		t.Errorf("per market: questions %v, want each market of interest", got)
	}

	answer := []domain.Order{{Symbol: "TRXUSDC"}, {Symbol: "XRPUSDC"}}
	got := coveredBy(interest, answer)
	keys := make([]string, 0, len(got))
	for s := range got {
		keys = append(keys, string(s))
	}
	sort.Strings(keys)
	if !reflect.DeepEqual(keys, []string{"TRXUSDC", "XRPUSDC"}) {
		t.Errorf("covered %v, want the market asked about and the one found", keys)
	}
}
