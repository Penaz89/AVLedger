package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	totpDigits     = 6
	totpPeriodSec  = 30
	totpWindow     = 1 // +/- 1 step (30s) clock skew tolerance
	recoveryCount  = 8
	totpIssuerName = "AVLedger"
)

var base32NoPad = base32.StdEncoding.WithPadding(base32.NoPadding)

// GenerateTOTPSecret generates a 160-bit cryptographically random Base32 secret (32 chars).
func GenerateTOTPSecret() (string, error) {
	raw := make([]byte, 20)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return base32NoPad.EncodeToString(raw), nil
}

// FormatTOTPSecret splits a Base32 secret into 4-character groups for manual entry.
func FormatTOTPSecret(secret string) string {
	s := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(secret), " ", ""))
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if i > 0 && i%4 == 0 {
			b.WriteByte(' ')
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// BuildTOTPURI constructs an otpauth:// URI compatible with Google Authenticator,
// Apple Passwords, Bitwarden, 1Password, Authy, Aegis, and KeePassXC.
func BuildTOTPURI(issuer, username, secret string) string {
	iss := strings.TrimSpace(issuer)
	if iss == "" {
		iss = totpIssuerName
	}
	label := url.PathEscape(iss) + ":" + url.PathEscape(strings.TrimSpace(username))
	q := url.Values{}
	q.Set("secret", strings.ToUpper(strings.TrimSpace(secret)))
	q.Set("issuer", iss)
	return "otpauth://totp/" + label + "?" + q.Encode()
}

// ComputeTOTP computes a 6-digit RFC 6238 / RFC 4226 HMAC-SHA1 TOTP code for a given time step.
func ComputeTOTP(secret string, step int64) (string, error) {
	norm := strings.ToUpper(strings.TrimRight(strings.ReplaceAll(strings.TrimSpace(secret), " ", ""), "="))
	key, err := base32NoPad.DecodeString(norm)
	if err != nil {
		return "", fmt.Errorf("invalid base32 secret: %w", err)
	}
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(step))

	mac := hmac.New(sha1.New, key)
	mac.Write(msg[:])
	sum := mac.Sum(nil)

	offset := sum[len(sum)-1] & 0x0f
	codeInt := (uint32(sum[offset]&0x7f) << 24) |
		(uint32(sum[offset+1]) << 16) |
		(uint32(sum[offset+2]) << 8) |
		uint32(sum[offset+3])
	otp := codeInt % 1000000
	return fmt.Sprintf("%06d", otp), nil
}

// VerifyTOTP validates a 6-digit TOTP code against secret at time now with +/-1 step skew.
// Rejects replay of any step <= lastStep. Returns (matchedStep, true) if valid.
func VerifyTOTP(secret, rawCode string, now time.Time, lastStep int64) (int64, bool) {
	code := normalizeDigits(rawCode)
	if len(code) != totpDigits {
		return 0, false
	}
	curStep := now.Unix() / totpPeriodSec
	var matchedStep int64
	found := false

	// Check all window slots without short-circuiting for uniform timing.
	for delta := int64(-totpWindow); delta <= totpWindow; delta++ {
		step := curStep + delta
		if step < 0 {
			continue
		}
		expected, err := ComputeTOTP(secret, step)
		if err != nil {
			return 0, false
		}
		if subtle.ConstantTimeCompare([]byte(code), []byte(expected)) == 1 && !found {
			matchedStep = step
			found = true
		}
	}
	if !found {
		return 0, false
	}
	if lastStep > 0 && matchedStep <= lastStep {
		return 0, false
	}
	return matchedStep, true
}

func normalizeDigits(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= '0' && c <= '9' {
			b.WriteByte(c)
		} else if c != ' ' && c != '-' && c != '\t' {
			return ""
		}
	}
	return b.String()
}

// GenerateRecoveryCodes generates n single-use recovery codes formatted as XXXX-XXXX.
func GenerateRecoveryCodes(n int) ([]string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // 32 unambiguous chars (5 bits/char)
	codes := make([]string, 0, n)
	buf := make([]byte, 8)
	for i := 0; i < n; i++ {
		if _, err := rand.Read(buf); err != nil {
			return nil, err
		}
		var out [8]byte
		for j, b := range buf {
			out[j] = alphabet[int(b)%len(alphabet)]
		}
		codes = append(codes, string(out[:4])+"-"+string(out[4:]))
	}
	return codes, nil
}

func normalizeRecoveryCode(s string) string {
	s = strings.ToUpper(strings.TrimSpace(s))
	s = strings.ReplaceAll(s, "-", "")
	s = strings.ReplaceAll(s, " ", "")
	return s
}
