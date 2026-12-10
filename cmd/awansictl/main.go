// Command awansictl is the developer CLI for the terminal: probing venues,
// capturing frames for golden tests, and repairing an
// exchange key's status.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	switch os.Args[1] {
	case "probe":
		if err := cmdProbe(ctx, os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, "awansictl probe:", err)
			os.Exit(1)
		}
	case "cred":
		if err := cmdCred(ctx, os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, "awansictl cred:", err)
			os.Exit(1)
		}
	case "counts":
		if err := cmdCounts(ctx, os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, "awansictl counts:", err)
			os.Exit(1)
		}
	case "-h", "--help", "help":
		usage()
	default:
		fmt.Fprintf(os.Stderr, "awansictl: unknown command %q\n\n", os.Args[1])
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprint(os.Stderr, `awansictl, developer CLI for the trading terminal

usage:
  awansictl probe streams [--symbol BTCUSDC] [--window 8s]
        Subscribe to each public Hyperliquid stream and report whether it delivers.

  awansictl probe feeds
        Open one BTCUSDC feed for fourteen seconds and report what
        arrived: candles, books, quotes, and whether the book stayed in sync.

  awansictl cred [--venue hyperliquid] [--status ok]
        Show one Hyperliquid key's status, or set it. For a key the daemon marked
        failed for a reason that was not the key's fault.

  awansictl counts
        How many orders, fills, users and keys the database holds.
`)
}

func cmdProbe(ctx context.Context, args []string) error {
	if len(args) > 0 && args[0] == "feeds" {
		return probeFeeds(ctx)
	}
	if len(args) == 0 || args[0] != "streams" {
		return fmt.Errorf("usage: awansictl probe streams|feeds [flags]")
	}

	fs := flag.NewFlagSet("probe streams", flag.ExitOnError)
	symbol := fs.String("symbol", "BTCUSDC", "symbol to probe")
	window := fs.Duration("window", 8*time.Second, "how long to listen per stream")
	capture := fs.String("capture", "", "directory to write sample frames into, for decoder fixtures")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}

	venues := domain.LiveVenues()

	fmt.Fprintf(os.Stderr, "probing %s for %s, %s per stream...\n\n",
		strings.Join(venueNames(venues), ", "), *symbol, *window)

	results := ProbeStreams(ctx, venues, *symbol, *window)

	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "VENUE\tSTREAM\tMSGS\tPRINTS\tPER FRAME\tACKS\tVERDICT\tFIRST PAYLOAD")
	for _, r := range results {
		verdict := "delivers"
		switch {
		case r.Err != nil:
			verdict = "ERROR: " + r.Err.Error()
		case r.Reject != "":
			verdict = "REJECTED: " + r.Reject
		case r.Messages == 0 && r.Acks > 0:
			verdict = "SILENT (subscribed, no data)"
		case r.Messages == 0:
			verdict = "SILENT"
		}
		// Prints and the ratio are left blank on streams that carry no trades,
		// so a book channel does not read as one print per frame.
		prints, ratio := "-", "-"
		if r.Trades && r.Messages > 0 {
			prints = strconv.Itoa(r.Prints)
			ratio = fmt.Sprintf("%.2f", float64(r.Prints)/float64(r.Messages))
		}
		fmt.Fprintf(w, "%s\t%s\t%d\t%s\t%s\t%d\t%s\t%s\n",
			r.Venue, r.Stream, r.Messages, prints, ratio, r.Acks, verdict, r.First)
	}
	if err := w.Flush(); err != nil {
		return err
	}
	if *capture != "" {
		if err := WriteCaptures(*capture, results); err != nil {
			return fmt.Errorf("writing captures: %w", err)
		}
		fmt.Fprintln(os.Stderr)
		fmt.Fprintln(os.Stderr, "sample frames written to", *capture)
	}
	return nil
}

func venueNames(vs []domain.Venue) []string {
	out := make([]string, len(vs))
	for i, v := range vs {
		out[i] = string(v)
	}
	return out
}
