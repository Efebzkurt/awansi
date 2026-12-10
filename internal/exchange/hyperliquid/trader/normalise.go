package trader

import (
	"strconv"
	"strings"
)

func parseFloat(v string) (float64, bool) {
	n, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
	if err != nil {
		return 0, false
	}
	return n, true
}

// rejectReason digs the venue's own words out of the raw payload.
//
// Worth the lookup: "order would immediately trigger" and "insufficient margin"
// are different problems with different fixes, and a generic "rejected" sends
// the user to the exchange's website to find out which.
func rejectReason(info map[string]any) string {
	for _, k := range []string{"msg", "message", "sMsg", "retMsg", "rejectReason", "error"} {
		if v, ok := info[k]; ok {
			if str, ok := v.(string); ok && str != "" && !strings.EqualFold(str, "ok") {
				return str
			}
		}
	}
	return ""
}

func asFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case string:
		return parseFloat(n)
	}
	return 0, false
}

func asMap(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}
