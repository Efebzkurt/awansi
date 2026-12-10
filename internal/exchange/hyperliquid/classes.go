package hyperliquid

import "strings"

// Asset classes. Hyperliquid's listing says nothing about what a market is:
// xyz:TSLA, xyz:GOLD and xyz:EUR are three rows of the same shape. So the class
// is this project's own reading, kept in one table, and a coin the table has
// not met is "other" until somebody files it.
const (
	ClassCrypto    = "crypto"
	ClassStock     = "stock"
	ClassIndex     = "index"
	ClassCommodity = "commodity"
	ClassFX        = "fx"
	ClassPreIPO    = "preipo"
	ClassOther     = "other"
)

// xyzClasses is every market the xyz exchange has listed, by its coin without
// the "xyz:" prefix, and the kind of thing it tracks. A test holds it against
// the captured listing, so a new market fails the build rather than drifting
// into "other" unnoticed.
//
// Names are not here. They are in xyzNames, read from trade.xyz's own
// description of each market rather than guessed from the ticker: ANT was once
// filed as Ant Group when trade.xyz's ANT is Anthropic.
var xyzClasses = map[string]string{
	// Indices and the funds that track one.
	"XYZ100": ClassIndex,
	"SP500":  ClassIndex,
	"JP225":  ClassIndex,
	"KR200":  ClassIndex,
	"NIFTY":  ClassIndex,
	"IBOV":   ClassIndex,
	"DXY":    ClassIndex,
	"VIX":    ClassIndex,
	"VOL":    ClassIndex,
	"EWY":    ClassIndex,
	"EWJ":    ClassIndex,
	"EWZ":    ClassIndex,
	"EWT":    ClassIndex,
	"XLE":    ClassIndex,
	"SMH":    ClassIndex,
	"SOXL":   ClassIndex,
	"TLT":    ClassIndex,
	"XBI":    ClassIndex,
	"URNM":   ClassIndex,
	"MAGS":   ClassIndex,
	"KORU":   ClassIndex,
	"MUU":    ClassIndex,
	"SNXX":   ClassIndex,
	"BOT":    ClassIndex,
	"DRAM":   ClassIndex,

	// Commodities.
	"GOLD":      ClassCommodity,
	"SILVER":    ClassCommodity,
	"PLATINUM":  ClassCommodity,
	"PALLADIUM": ClassCommodity,
	"COPPER":    ClassCommodity,
	"ALUMINIUM": ClassCommodity,
	"URANIUM":   ClassCommodity,
	"CL":        ClassCommodity,
	"BRENTOIL":  ClassCommodity,
	"NATGAS":    ClassCommodity,
	"TTF":       ClassCommodity,
	"HO":        ClassCommodity,
	"CORN":      ClassCommodity,
	"WHEAT":     ClassCommodity,
	"H100":      ClassCommodity,

	// Currencies.
	"EUR": ClassFX,
	"JPY": ClassFX,
	"GBP": ClassFX,
	"KRW": ClassFX,

	// Companies not yet listed anywhere.
	"SPCX": ClassPreIPO,
	"OAI":  ClassPreIPO,
	// trade.xyz's Anthropic market is ANT, not ANTH: ANTH is the ticker other
	// exchanges on Hyperliquid list it under, and xyz lists no ANTH.
	"ANT":     ClassPreIPO,
	"SHEIN":   ClassPreIPO,
	"MINIMAX": ClassPreIPO,
	"ZHIPU":   ClassPreIPO,
	"UNITREE": ClassPreIPO,
	"CXMT":    ClassPreIPO,
	"YMTC":    ClassPreIPO,
	"JIO":     ClassPreIPO,
	"OURA":    ClassPreIPO,

	// Shares.
	"TSLA":      ClassStock,
	"NVDA":      ClassStock,
	"HOOD":      ClassStock,
	"INTC":      ClassStock,
	"PLTR":      ClassStock,
	"COIN":      ClassStock,
	"META":      ClassStock,
	"AAPL":      ClassStock,
	"MSFT":      ClassStock,
	"ORCL":      ClassStock,
	"GOOGL":     ClassStock,
	"AMZN":      ClassStock,
	"AMD":       ClassStock,
	"MU":        ClassStock,
	"SNDK":      ClassStock,
	"MSTR":      ClassStock,
	"STRC":      ClassStock,
	"CRCL":      ClassStock,
	"NFLX":      ClassStock,
	"COST":      ClassStock,
	"LLY":       ClassStock,
	"SKHX":      ClassStock,
	"SKHY":      ClassStock,
	"TSM":       ClassStock,
	"RIVN":      ClassStock,
	"BABA":      ClassStock,
	"SMSN":      ClassStock,
	"USAR":      ClassStock,
	"CRWV":      ClassStock,
	"GME":       ClassStock,
	"SOFTBANK":  ClassStock,
	"HYUNDAI":   ClassStock,
	"KIOXIA":    ClassStock,
	"HIMS":      ClassStock,
	"DKNG":      ClassStock,
	"LITE":      ClassStock,
	"BX":        ClassStock,
	"MRVL":      ClassStock,
	"RKLB":      ClassStock,
	"BIRD":      ClassStock,
	"CBRS":      ClassStock,
	"ZM":        ClassStock,
	"EBAY":      ClassStock,
	"ARM":       ClassStock,
	"ASML":      ClassStock,
	"BB":        ClassStock,
	"DELL":      ClassStock,
	"IBM":       ClassStock,
	"AVGO":      ClassStock,
	"NOW":       ClassStock,
	"NBIS":      ClassStock,
	"WDC":       ClassStock,
	"NOK":       ClassStock,
	"BE":        ClassStock,
	"QCOM":      ClassStock,
	"AMAT":      ClassStock,
	"IBIDEN":    ClassStock,
	"GIGADEV":   ClassStock,
	"GEV":       ClassStock,
	"IREN":      ClassStock,
	"NET":       ClassStock,
	"CRWD":      ClassStock,
	"RDDT":      ClassStock,
	"AAOI":      ClassStock,
	"MRNA":      ClassStock,
	"BMNR":      ClassStock,
	"CVX":       ClassStock,
	"LRCX":      ClassStock,
	"UMC":       ClassStock,
	"CAMBRICON": ClassStock,
	"TWST":      ClassStock,
	"GLW":       ClassStock,
	"ACN":       ClassStock,
	"INNOLIGHT": ClassStock,
	"AMEC":      ClassStock,
	"CATL":      ClassStock,
	"RELIANCE":  ClassStock,
	"SNAP":      ClassStock,
	"TTWO":      ClassStock,
	"ICE":       ClassStock,
	"NU":        ClassStock,
	"MELI":      ClassStock,
	"STX":       ClassStock,
	"PANW":      ClassStock,

	// Listed, but what they track is not plain from the name alone.
	"PURRDAT": ClassOther,
	"QNT":     ClassOther,
	"SHAZ":    ClassOther,
	"KSTR":    ClassOther,
	"NCLD":    ClassOther,
	"LYTE":    ClassOther,
}

// classOf is the kind of thing a coin tracks, and whether the table knew it. A
// main list coin is crypto. A builder coin is looked up without its exchange's
// prefix.
func classOf(dex, coin string) (string, bool) {
	if dex == "" {
		return ClassCrypto, true
	}
	if dex == XYZ {
		if c, ok := xyzClasses[strings.ToUpper(strings.TrimPrefix(coin, dex+":"))]; ok {
			return c, true
		}
	}
	return ClassOther, false
}
