package hyperliquid

import "strings"

// xyzNames is what each xyz market is called, by its coin without the "xyz:"
// prefix. Hyperliquid's listing carries a ticker and nothing else, so the
// names come from trade.xyz, the exchange that lists these markets: its
// specification index describes every market in a sentence ("TSLA references
// 1 share of Tesla, Inc. common stock"), keyed by the same coin Hyperliquid
// sends. Each name here is the short form of the thing that sentence names,
// the one the docs themselves use in the next sentence ("Tesla designs..."),
// and nothing is filled in from what a ticker usually means elsewhere: ANT was
// once filed as Ant Group, and trade.xyz's ANT is Anthropic.
//
// Kept here rather than read from the docs at run time, because the docs are a
// web page and not an API, and a page's layout is not a promise. A market
// missing from this table keeps its ticker, which is what it showed before.
//
// Read 2026-11-25 from
// https://docs.trade.xyz/perpetuals/specifications-and-schedules/specification-index
// and pre-ipo-specification-index beside it. Each row there carries
// data-market-coin, the coin as Hyperliquid sends it, which is the key here
// even where the docs' own label differs (WTIOIL is CL, USDJPY is JPY).
var xyzNames = map[string]string{
	// Indices, and the funds that track one. XYZ100 is unnamed: the docs
	// describe it as "a modified market-capitalization-weighted index of
	// 100" companies and give it no name but its ticker.
	"SP500": "S&P 500",
	"JP225": "Japan 225",
	"KR200": "Korea 200",
	"NIFTY": "NIFTY 50",
	"EWY":   "iShares MSCI South Korea ETF",
	"EWJ":   "iShares MSCI Japan ETF",
	"EWZ":   "iShares MSCI Brazil ETF",
	"EWT":   "iShares MSCI Taiwan ETF",
	"XLE":   "Energy Select Sector SPDR ETF",
	"SMH":   "VanEck Semiconductor ETF",
	"SOXL":  "Direxion Daily Semiconductor Bull 3X",
	"TLT":   "iShares 20+ Year Treasury Bond ETF",
	"XBI":   "SPDR S&P Biotech ETF",
	"URNM":  "Sprott Uranium Miners ETF",
	"MAGS":  "Roundhill Magnificent Seven ETF",
	"KORU":  "Direxion Daily MSCI South Korea Bull 3X",
	"MUU":   "Direxion Daily MU Bull 2X ETF",
	"SNXX":  "Tradr 2X Long SNDK Daily ETF",
	"BOT":   "RoboStrategy",
	"DRAM":  "Roundhill Memory ETF",
	"KSTR":  "KraneShares China Tech & Semi STAR 50 ETF",
	"NCLD":  "Roundhill Neocloud ETF",
	"LYTE":  "Roundhill Photonics & Optics ETF",

	// Commodities. CL is what the docs list as WTIOIL, and HO as DIESEL.
	"GOLD":      "Gold",
	"SILVER":    "Silver",
	"PLATINUM":  "Platinum",
	"PALLADIUM": "Palladium",
	"COPPER":    "Copper",
	"CL":        "WTI Crude Oil",
	"BRENTOIL":  "Brent Crude Oil",
	"NATGAS":    "Natural Gas",
	"HO":        "Diesel",

	// Currencies. Each market is the pair the docs name, the first currency
	// priced in the second: JPY is USDJPY, yen per dollar.
	"EUR": "Euro / US Dollar",
	"JPY": "US Dollar / Japanese Yen",
	"GBP": "Pound Sterling / US Dollar",

	// Companies not yet listed, or listed since and kept under the same coin.
	"ANT":     "Anthropic",
	"SPCX":    "SpaceX",
	"OURA":    "Oura",
	"JIO":     "Jio Platforms",
	"SHEIN":   "SHEIN",
	"UNITREE": "Unitree Robotics",
	"CXMT":    "ChangXin Memory Technologies",
	"QNT":     "Quantinuum",
	"CBRS":    "Cerebras",
	"MINIMAX": "MiniMax",
	"ZHIPU":   "Zhipu AI",

	// Shares. SKHX is the Korean share and SKHY the Nasdaq ADS, so the
	// second says so rather than both reading SK hynix.
	"TSLA":      "Tesla",
	"NVDA":      "NVIDIA",
	"GOOGL":     "Alphabet",
	"INTC":      "Intel",
	"MU":        "Micron",
	"PLTR":      "Palantir",
	"ORCL":      "Oracle",
	"MSTR":      "Strategy",
	"STRC":      "Strategy Stretch Preferred",
	"MSFT":      "Microsoft",
	"META":      "Meta",
	"AMZN":      "Amazon",
	"AMD":       "Advanced Micro Devices",
	"AAPL":      "Apple",
	"COIN":      "Coinbase",
	"HOOD":      "Robinhood",
	"NFLX":      "Netflix",
	"CRCL":      "Circle",
	"SNDK":      "Sandisk",
	"RIVN":      "Rivian",
	"USAR":      "USA Rare Earth",
	"TSM":       "Taiwan Semiconductor",
	"SKHX":      "SK hynix",
	"SKHY":      "SK hynix ADS",
	"SMSN":      "Samsung Electronics",
	"HYUNDAI":   "Hyundai Motor",
	"BABA":      "Alibaba",
	"CRWV":      "CoreWeave",
	"DKNG":      "DraftKings",
	"HIMS":      "Hims & Hers",
	"COST":      "Costco",
	"LLY":       "Eli Lilly",
	"BIRD":      "Smartbird",
	"BX":        "Blackstone",
	"LITE":      "Lumentum",
	"GME":       "GameStop",
	"RKLB":      "Rocket Lab",
	"MRVL":      "Marvell",
	"ZM":        "Zoom",
	"EBAY":      "eBay",
	"PURRDAT":   "Hyperliquid Strategies",
	"ARM":       "Arm",
	"BB":        "BlackBerry",
	"ASML":      "ASML",
	"IBM":       "IBM",
	"DELL":      "Dell",
	"AVGO":      "Broadcom",
	"NOW":       "ServiceNow",
	"WDC":       "Western Digital",
	"NBIS":      "Nebius",
	"BE":        "Bloom Energy",
	"NOK":       "Nokia",
	"QCOM":      "Qualcomm",
	"KIOXIA":    "Kioxia",
	"SOFTBANK":  "SoftBank Group",
	"AMAT":      "Applied Materials",
	"SHAZ":      "Sharon AI",
	"GIGADEV":   "GigaDevice",
	"GEV":       "GE Vernova",
	"IREN":      "IREN",
	"AAOI":      "Applied Optoelectronics",
	"RDDT":      "Reddit",
	"NET":       "Cloudflare",
	"CRWD":      "CrowdStrike",
	"MRNA":      "Moderna",
	"BMNR":      "BitMine",
	"CVX":       "Chevron",
	"UMC":       "United Microelectronics",
	"LRCX":      "Lam Research",
	"GLW":       "Corning",
	"TWST":      "Twist Bioscience",
	"CAMBRICON": "Cambricon",
	"RELIANCE":  "Reliance Industries",
	"ICE":       "Intercontinental Exchange",
	"TTWO":      "Take-Two Interactive",
	"PANW":      "Palo Alto Networks",
}

// nameOf is what a market is called, or "" where nobody who knows has said.
// The main list is crypto, named from the market cap ranking elsewhere, so
// only a builder coin is looked up here.
func nameOf(dex, coin string) string {
	if dex != XYZ {
		return ""
	}
	return xyzNames[strings.ToUpper(strings.TrimPrefix(coin, dex+":"))]
}
