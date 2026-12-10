package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// cmdCred reads and repairs the status column on one exchange credential.
//
// Deliberately not a route: the daemon marks a key failed when the venue
// refuses a signed request, and nothing marks it ok again except reconnecting
// it, which costs the user a new approval from their wallet. When the refusal
// was environmental rather than a real fault with the key, the row is
// right and the flag is wrong, and this sets the flag back.
//
// Before the verify route existed this was the only way to do that; the route
// now asks the venue again, which is better when the venue can be reached.
func cmdCred(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("cred", flag.ExitOnError)
	venue := fs.String("venue", string(domain.Hyperliquid), "venue of the credential")
	status := fs.String("status", "", "new status; empty only reports what is there")
	if err := fs.Parse(args); err != nil {
		return err
	}
	v, err := domain.ParseVenue(*venue)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	st, err := store.Open(ctx, os.Getenv("AWANSI_DATABASE_URL"))
	if err != nil {
		return err
	}
	defer st.Close()

	u, err := st.LocalUser(ctx)
	if err != nil {
		return err
	}
	show := func(when string) error {
		c, err := st.Credential(ctx, u.ID, v)
		if err != nil {
			return fmt.Errorf("%s: %w", when, err)
		}
		fmt.Printf("%-7s %s status=%s updated=%s note=%q\n",
			when, v, c.Status, c.UpdatedAt.Local().Format(time.RFC3339), c.StatusNote)
		return nil
	}

	if err := show("before"); err != nil {
		return err
	}
	if *status == "" {
		return nil
	}
	if err := st.SetCredentialStatus(ctx, u.ID, v, *status, ""); err != nil {
		return err
	}
	return show("after")
}

// cmdCounts prints how many rows the tables that matter hold.
func cmdCounts(ctx context.Context, _ []string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	st, err := store.Open(ctx, os.Getenv("AWANSI_DATABASE_URL"))
	if err != nil {
		return err
	}
	defer st.Close()
	rows, err := st.RowCounts(ctx)
	if err != nil {
		return err
	}
	for _, r := range rows {
		if r.Err != nil {
			fmt.Printf("%-22s error: %v\n", r.Table, r.Err)
			continue
		}
		fmt.Printf("%-22s %d\n", r.Table, r.Rows)
	}
	return nil
}
