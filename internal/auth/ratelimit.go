package auth

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	loginMaxFailures = 8
	loginWindow      = 5 * time.Minute
)

type loginRateLimiter struct {
	mu       sync.Mutex
	failures map[string][]time.Time
	lastGC   time.Time
}

func newLoginRateLimiter() *loginRateLimiter {
	return &loginRateLimiter{
		failures: make(map[string][]time.Time),
		lastGC:   time.Now(),
	}
}

// clientIP extracts the real client IP behind Cloudflare + Nginx Proxy Manager.
func clientIP(r *http.Request) string {
	if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
		return cf
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		first := strings.TrimSpace(strings.Split(xff, ",")[0])
		if first != "" {
			return first
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

// check returns (allowed, retryAfterSeconds).
func (l *loginRateLimiter) check(ip string, now time.Time) (bool, int) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.gcLocked(now)
	list := pruneWindow(l.failures[ip], now.Add(-loginWindow))
	if len(list) == 0 {
		delete(l.failures, ip)
		return true, 0
	}
	l.failures[ip] = list
	if len(list) >= loginMaxFailures {
		oldest := list[0]
		rem := int(time.Until(oldest.Add(loginWindow)).Seconds())
		if rem < 1 {
			rem = 1
		}
		return false, rem
	}
	return true, 0
}

func (l *loginRateLimiter) recordFailure(ip string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.gcLocked(now)
	list := pruneWindow(l.failures[ip], now.Add(-loginWindow))
	l.failures[ip] = append(list, now)
}

func (l *loginRateLimiter) reset(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.failures, ip)
}

func (l *loginRateLimiter) gcLocked(now time.Time) {
	if now.Sub(l.lastGC) < 10*time.Minute {
		return
	}
	cutoff := now.Add(-loginWindow)
	for ip, list := range l.failures {
		kept := pruneWindow(list, cutoff)
		if len(kept) == 0 {
			delete(l.failures, ip)
		} else {
			l.failures[ip] = kept
		}
	}
	l.lastGC = now
}

func pruneWindow(ts []time.Time, cutoff time.Time) []time.Time {
	if len(ts) == 0 {
		return nil
	}
	i := 0
	for i < len(ts) && ts[i].Before(cutoff) {
		i++
	}
	if i == len(ts) {
		return nil
	}
	return ts[i:]
}
