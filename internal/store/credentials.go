package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/google/uuid"
)

// ErrNoCredential means this user has not connected that exchange.
var ErrNoCredential = errors.New("store: no credential for that exchange")

// Credential status values.
const (
	CredUnverified = "unverified"
	CredOK         = "ok"
	CredFailed     = "failed"
	CredRevoked    = "revoked"
)

// Credential is one stored exchange key.
//
// Sealed is the encrypted material and never leaves this struct in a response:
// handlers project onto a public view instead. The plaintext is only ever
// produced by secrets.Keyring.OpenSecret, and only with the matching AAD.
type Credential struct {
	ID     uuid.UUID
	UserID uuid.UUID
	Venue  domain.Venue
	Label  string

	Sealed secrets.Sealed
	Last4  string

	Permissions domain.KeyInfo
	Status      string
	StatusNote  string

	// Account is which account under the key is traded, where a key reads
	// more than one (Propr's challenges), or "" for the venue's own choice.
	// Kept when the key is replaced; set by SetCredentialAccount.
	Account string

	CreatedAt  time.Time
	UpdatedAt  time.Time
	VerifiedAt *time.Time
}

// AAD is the identity this credential's ciphertext is bound to.
//
// A single method rather than three call sites assembling it, because the whole
// isolation guarantee rests on these three fields being exactly what they were
// at seal time. Building it by hand somewhere would be the way that breaks.
func (c Credential) AAD() secrets.AAD {
	return secrets.AAD{UserID: c.UserID, CredID: c.ID, Venue: string(c.Venue)}
}

// CredentialID returns the row id for a user's venue, creating none.
//
// Connecting a replacement key reuses the existing id so the row keeps its
// history, created_at, and anything that ever comes to reference it. The id
// is also part of the AAD, so it must be known before the new secret is sealed,
// which is why this is a separate call rather than something SaveCredential
// could work out for itself.
func (s *Store) CredentialID(ctx context.Context, userID uuid.UUID, venue domain.Venue) (uuid.UUID, error) {
	var id uuid.UUID
	err := s.DB.QueryRowContext(ctx,
		`SELECT id FROM exchange_credentials WHERE user_id = $1 AND venue = $2`,
		userID, string(venue)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return uuid.New(), nil
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("store: credential id: %w", err)
	}
	return id, nil
}

// SaveCredential inserts or replaces a user's key for one venue.
func (s *Store) SaveCredential(ctx context.Context, c Credential) error {
	if c.ID == uuid.Nil || c.UserID == uuid.Nil || c.Venue == "" {
		return fmt.Errorf("store: a credential needs an id, a user and a venue")
	}
	perms, err := json.Marshal(c.Permissions)
	if err != nil {
		return err
	}
	_, err = s.DB.ExecContext(ctx,
		`INSERT INTO exchange_credentials
		   (id, user_id, venue, label, key_version, salt, wrapped_dek, secret_ct,
		    api_key_last4, permissions, status, status_note, verified_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())
		 ON CONFLICT (user_id, venue) DO UPDATE SET
		   label = EXCLUDED.label,
		   key_version = EXCLUDED.key_version,
		   salt = EXCLUDED.salt,
		   wrapped_dek = EXCLUDED.wrapped_dek,
		   secret_ct = EXCLUDED.secret_ct,
		   api_key_last4 = EXCLUDED.api_key_last4,
		   permissions = EXCLUDED.permissions,
		   status = EXCLUDED.status,
		   status_note = EXCLUDED.status_note,
		   verified_at = EXCLUDED.verified_at,
		   updated_at = now()`,
		c.ID, c.UserID, string(c.Venue), c.Label,
		c.Sealed.Version, c.Sealed.Salt, c.Sealed.WrappedDEK, c.Sealed.Ciphertext,
		c.Last4, perms, c.Status, c.StatusNote, c.VerifiedAt)
	if err != nil {
		return fmt.Errorf("store: save credential: %w", err)
	}
	return nil
}

const credentialColumns = `id, user_id, venue, label, key_version, salt, wrapped_dek,
	secret_ct, api_key_last4, permissions, status, status_note,
	created_at, updated_at, verified_at, account`

func scanCredential(row rowScanner) (Credential, error) {
	var c Credential
	var venue string
	var perms []byte
	var verified sql.NullTime
	if err := row.Scan(&c.ID, &c.UserID, &venue, &c.Label,
		&c.Sealed.Version, &c.Sealed.Salt, &c.Sealed.WrappedDEK, &c.Sealed.Ciphertext,
		&c.Last4, &perms, &c.Status, &c.StatusNote,
		&c.CreatedAt, &c.UpdatedAt, &verified, &c.Account); err != nil {
		return Credential{}, err
	}
	c.Venue = domain.Venue(venue)
	if len(perms) > 0 {
		// A permissions blob that will not parse is not worth failing a login
		// over: it is a display detail, and the credential itself still works.
		_ = json.Unmarshal(perms, &c.Permissions)
	}
	if verified.Valid {
		t := verified.Time
		c.VerifiedAt = &t
	}
	return c, nil
}

// Credential returns one user's key for one venue.
//
// Both halves of the key are in the WHERE clause. Fetching by id alone and
// checking the owner afterwards is the shape that eventually ships a missing
// check; there is no id-only variant of this query to reach for.
func (s *Store) Credential(ctx context.Context, userID uuid.UUID, venue domain.Venue) (Credential, error) {
	c, err := scanCredential(s.DB.QueryRowContext(ctx,
		`SELECT `+credentialColumns+` FROM exchange_credentials
		 WHERE user_id = $1 AND venue = $2`, userID, string(venue)))
	if errors.Is(err, sql.ErrNoRows) {
		return Credential{}, ErrNoCredential
	}
	if err != nil {
		return Credential{}, fmt.Errorf("store: credential: %w", err)
	}
	return c, nil
}

// Credentials lists everything a user has connected.
func (s *Store) Credentials(ctx context.Context, userID uuid.UUID) ([]Credential, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT `+credentialColumns+` FROM exchange_credentials
		 WHERE user_id = $1 ORDER BY venue`, userID)
	if err != nil {
		return nil, fmt.Errorf("store: credentials: %w", err)
	}
	defer rows.Close()

	var out []Credential
	for rows.Next() {
		c, err := scanCredential(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// DeleteCredential disconnects an exchange.
//
// The row goes rather than being flagged. A user who disconnects an exchange is
// withdrawing permission to hold their key, and keeping the ciphertext to be
// tidy would be keeping exactly the thing they asked us to stop keeping.
func (s *Store) DeleteCredential(ctx context.Context, userID uuid.UUID, venue domain.Venue) error {
	res, err := s.DB.ExecContext(ctx,
		`DELETE FROM exchange_credentials WHERE user_id = $1 AND venue = $2`,
		userID, string(venue))
	if err != nil {
		return fmt.Errorf("store: delete credential: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNoCredential
	}
	return nil
}

// SetCredentialStatus records what the venue last said about a key.
//
// Called when a signed request is rejected, so the UI can show the exchange as
// broken with the venue's own reason rather than failing every action silently.
func (s *Store) SetCredentialStatus(ctx context.Context, userID uuid.UUID, venue domain.Venue, status, note string) error {
	_, err := s.DB.ExecContext(ctx,
		`UPDATE exchange_credentials
		    SET status = $3, status_note = $4, updated_at = now()
		  WHERE user_id = $1 AND venue = $2`,
		userID, string(venue), status, truncate(note, 400))
	return err
}

// SetCredentialAccount records which account under a key is traded, and the
// note that names it in the Exchanges dialog.
func (s *Store) SetCredentialAccount(ctx context.Context, userID uuid.UUID, venue domain.Venue, account, note string) error {
	res, err := s.DB.ExecContext(ctx,
		`UPDATE exchange_credentials
		    SET account = $3,
		        permissions = jsonb_set(permissions, '{note}', to_jsonb($4::text)),
		        updated_at = now()
		  WHERE user_id = $1 AND venue = $2`,
		userID, string(venue), account, note)
	if err != nil {
		return fmt.Errorf("store: credential account: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNoCredential
	}
	return nil
}

// CredentialUsers lists everyone with a usable key, for restarting streams
// after the daemon comes back up.
func (s *Store) CredentialUsers(ctx context.Context) ([]struct {
	UserID uuid.UUID
	Venue  domain.Venue
}, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT user_id, venue FROM exchange_credentials WHERE status = $1`, CredOK)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []struct {
		UserID uuid.UUID
		Venue  domain.Venue
	}
	for rows.Next() {
		var u uuid.UUID
		var v string
		if err := rows.Scan(&u, &v); err != nil {
			return nil, err
		}
		out = append(out, struct {
			UserID uuid.UUID
			Venue  domain.Venue
		}{u, domain.Venue(v)})
	}
	return out, rows.Err()
}
