package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"
)

const (
	ProviderNtfy     = "ntfy"
	ProviderGotify   = "gotify"
	ProviderTelegram = "telegram"
	ProviderDiscord  = "discord"
	ProviderWebhook  = "webhook"
)

type Channel struct {
	Provider string // ntfy | gotify | telegram | discord | webhook
	Endpoint string // URL (unused for telegram unless overridden in tests)
	Target   string // Telegram chat_id (optional topic fallback for ntfy)
	Secret   string // Bearer token / Gotify app token / Telegram bot token
}

type Message struct {
	Title    string
	Body     string
	Severity string // INFO | WARN | CRIT
	Event    string
	Tags     string // comma-separated ntfy tags
}

func normalizeProvider(p string) string {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case ProviderGotify:
		return ProviderGotify
	case ProviderTelegram:
		return ProviderTelegram
	case ProviderDiscord:
		return ProviderDiscord
	case ProviderWebhook:
		return ProviderWebhook
	default:
		return ProviderNtfy
	}
}

func isPrivateOrRestrictedAddr(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsValid() {
		return true
	}
	if addr.IsLoopback() || addr.IsPrivate() || addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() || addr.IsMulticast() || addr.IsUnspecified() {
		return true
	}
	// Block CGNAT 100.64.0.0/10 (Tailscale / carrier NAT) and documentation/reserved ranges for non-admin SSRF guard
	if addr.Is4() {
		b := addr.As4()
		if b[0] == 100 && b[1] >= 64 && b[1] <= 127 {
			return true
		}
		if b[0] == 0 || b[0] >= 240 {
			return true
		}
	}
	return false
}

// ValidateChannel validates provider credentials and endpoint URL.
// When allowPrivate is false (regular non-admin users), only public https:// URLs are permitted (SSRF guard).
func ValidateChannel(ch Channel, allowPrivate bool) (Channel, error) {
	ch.Provider = normalizeProvider(ch.Provider)
	ch.Endpoint = strings.TrimSpace(ch.Endpoint)
	ch.Target = strings.TrimSpace(ch.Target)
	ch.Secret = strings.TrimSpace(ch.Secret)

	switch ch.Provider {
	case ProviderTelegram:
		if ch.Secret == "" {
			return ch, fmt.Errorf("Telegram Bot Token mancante")
		}
		if ch.Target == "" {
			return ch, fmt.Errorf("Telegram Chat ID mancante")
		}
		if strings.ContainsAny(ch.Secret, " \t\r\n/\\?#") {
			return ch, fmt.Errorf("Telegram Bot Token non valido")
		}
		return ch, nil

	case ProviderGotify:
		if ch.Endpoint == "" {
			return ch, fmt.Errorf("URL server Gotify mancante")
		}
		if ch.Secret == "" {
			return ch, fmt.Errorf("Gotify App Token mancante")
		}
		cleanURL, err := validateEndpointURL(ch.Endpoint, allowPrivate)
		if err != nil {
			return ch, err
		}
		ch.Endpoint = strings.TrimRight(cleanURL, "/")
		return ch, nil

	case ProviderDiscord:
		if ch.Endpoint == "" {
			return ch, fmt.Errorf("Discord Webhook URL mancante")
		}
		cleanURL, err := validateEndpointURL(ch.Endpoint, allowPrivate)
		if err != nil {
			return ch, err
		}
		ch.Endpoint = cleanURL
		return ch, nil

	default: // ntfy, webhook
		if ch.Endpoint == "" {
			return ch, fmt.Errorf("URL endpoint notifica mancante")
		}
		cleanURL, err := validateEndpointURL(ch.Endpoint, allowPrivate)
		if err != nil {
			return ch, err
		}
		ch.Endpoint = cleanURL
		return ch, nil
	}
}

func validateEndpointURL(raw string, allowPrivate bool) (string, error) {
	s := strings.TrimSpace(raw)
	if !strings.HasPrefix(s, "https://") && !strings.HasPrefix(s, "http://") {
		s = "https://" + s
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" {
		return "", fmt.Errorf("URL endpoint non valido")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "https" && scheme != "http" {
		return "", fmt.Errorf("schema URL non supportato (usare https://)")
	}
	if !allowPrivate && scheme != "https" {
		return "", fmt.Errorf("per sicurezza è richiesto un endpoint HTTPS pubblico")
	}
	host := strings.ToLower(u.Hostname())
	if host == "" {
		return "", fmt.Errorf("hostname endpoint mancante")
	}
	if !allowPrivate {
		if host == "localhost" || strings.HasSuffix(host, ".local") ||
			strings.HasSuffix(host, ".internal") || strings.HasSuffix(host, ".localhost") ||
			!strings.Contains(host, ".") {
			return "", fmt.Errorf("endpoint privati o locali non consentiti per account standard")
		}
		if ip, err := netip.ParseAddr(host); err == nil && isPrivateOrRestrictedAddr(ip) {
			return "", fmt.Errorf("indirizzi IP privati/locali non consentiti per account standard")
		}
	}
	u.Scheme = scheme
	u.Fragment = ""
	return u.String(), nil
}

func newHTTPClient(allowPrivate bool) *http.Client {
	dialer := &net.Dialer{
		Timeout:   8 * time.Second,
		KeepAlive: 15 * time.Second,
	}
	if !allowPrivate {
		// Connect-time IP check defeats DNS rebinding & internal SSRF
		dialer.Control = func(network, address string, c syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return fmt.Errorf("indirizzo destinazione non valido")
			}
			addr, err := netip.ParseAddr(host)
			if err != nil || isPrivateOrRestrictedAddr(addr) {
				return fmt.Errorf("connessione bloccata verso rete privata/locale (protezione SSRF)")
			}
			return nil
		}
	}
	return &http.Client{
		Timeout: 12 * time.Second,
		Transport: &http.Transport{
			DialContext:           dialer.DialContext,
			TLSHandshakeTimeout:   8 * time.Second,
			ResponseHeaderTimeout: 10 * time.Second,
			DisableKeepAlives:     true,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func (s *Service) sendPush(ctx context.Context, ch Channel, msg Message, allowPrivate bool) error {
	ch, err := ValidateChannel(ch, allowPrivate)
	if err != nil {
		return err
	}
	if msg.Severity == "" {
		msg.Severity = "INFO"
	}
	if msg.Title == "" {
		msg.Title = "AVLedger"
	}

	client := s.HTTPClient
	if client == nil {
		client = newHTTPClient(allowPrivate)
	}

	var req *http.Request
	switch ch.Provider {
	case ProviderNtfy:
		targetURL := ch.Endpoint
		if ch.Target != "" && !strings.HasSuffix(targetURL, "/"+ch.Target) {
			targetURL = strings.TrimRight(targetURL, "/") + "/" + url.PathEscape(ch.Target)
		}
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, targetURL, strings.NewReader(msg.Body))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "text/plain; charset=utf-8")
		req.Header.Set("Title", sanitizeHeaderVal(msg.Title))
		prio := "3"
		if msg.Severity == "CRIT" {
			prio = "5"
		} else if msg.Severity == "WARN" {
			prio = "4"
		}
		req.Header.Set("Priority", prio)
		if msg.Tags != "" {
			req.Header.Set("Tags", sanitizeHeaderVal(msg.Tags))
		} else if msg.Severity == "CRIT" {
			req.Header.Set("Tags", "rotating_light,airplane")
		} else if msg.Severity == "WARN" {
			req.Header.Set("Tags", "warning,airplane")
		} else {
			req.Header.Set("Tags", "airplane")
		}
		if ch.Secret != "" {
			req.Header.Set("Authorization", "Bearer "+ch.Secret)
		}

	case ProviderGotify:
		prio := 5
		if msg.Severity == "CRIT" {
			prio = 8
		} else if msg.Severity == "WARN" {
			prio = 6
		}
		payload, _ := json.Marshal(map[string]any{
			"title":    msg.Title,
			"message":  msg.Body,
			"priority": prio,
		})
		gotifyURL := strings.TrimRight(ch.Endpoint, "/")
		if !strings.HasSuffix(gotifyURL, "/message") {
			gotifyURL += "/message"
		}
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, gotifyURL, bytes.NewReader(payload))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json; charset=utf-8")
		req.Header.Set("X-Gotify-Key", ch.Secret)

	case ProviderTelegram:
		base := strings.TrimRight(s.TelegramBaseURL, "/")
		if base == "" {
			base = "https://api.telegram.org"
		}
		tgURL := fmt.Sprintf("%s/bot%s/sendMessage", base, ch.Secret)
		text := fmt.Sprintf("%s\n\n%s", msg.Title, msg.Body)
		payload, _ := json.Marshal(map[string]any{
			"chat_id":                  ch.Target,
			"text":                     text,
			"disable_web_page_preview": true,
		})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, tgURL, bytes.NewReader(payload))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json; charset=utf-8")

	case ProviderDiscord:
		color := 0x38C5DC // cyan
		if msg.Severity == "CRIT" {
			color = 0xFF4D3D
		} else if msg.Severity == "WARN" {
			color = 0xFFA51F
		}
		payload, _ := json.Marshal(map[string]any{
			"embeds": []map[string]any{
				{
					"title":       msg.Title,
					"description": msg.Body,
					"color":       color,
					"timestamp":   time.Now().UTC().Format(time.RFC3339),
				},
			},
		})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, ch.Endpoint, bytes.NewReader(payload))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json; charset=utf-8")

	default: // Generic JSON Webhook
		payload, _ := json.Marshal(map[string]any{
			"app":       "AVLedger",
			"event":     msg.Event,
			"severity":  msg.Severity,
			"title":     msg.Title,
			"message":   msg.Body,
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, ch.Endpoint, bytes.NewReader(payload))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json; charset=utf-8")
		if ch.Secret != "" {
			req.Header.Set("Authorization", "Bearer "+ch.Secret)
		}
	}

	req.Header.Set("User-Agent", "AVLedger-Notify")
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("invio notifica fallito: %s", redactSecret(err.Error(), ch.Secret))
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 256))
		cleanSnip := redactSecret(strings.TrimSpace(strings.ReplaceAll(string(snippet), "\n", " ")), ch.Secret)
		if cleanSnip != "" {
			return fmt.Errorf("provider %s ha risposto HTTP %d (%s)", ch.Provider, resp.StatusCode, cleanSnip)
		}
		return fmt.Errorf("provider %s ha risposto HTTP %d", ch.Provider, resp.StatusCode)
	}
	return nil
}

func redactSecret(s, secret string) string {
	if secret != "" {
		s = strings.ReplaceAll(s, secret, "***")
		s = strings.ReplaceAll(s, url.PathEscape(secret), "***")
	}
	return s
}

func sanitizeHeaderVal(s string) string {
	s = strings.ReplaceAll(s, "\r", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.ReplaceAll(s, "·", "-")
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r >= 0x20 && r <= 0x7E {
			b.WriteRune(r)
		} else {
			b.WriteByte(' ')
		}
	}
	return strings.TrimSpace(b.String())
}
