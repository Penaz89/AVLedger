package auth

import (
	"net/http/httptest"
	"testing"
	"time"
)

func TestLoginRateLimiter(t *testing.T) {
	l := newLoginRateLimiter()
	now := time.Now()
	ip := "203.0.113.10"

	for i := 0; i < loginMaxFailures; i++ {
		if ok, _ := l.check(ip, now); !ok {
			t.Fatalf("attempt %d should be allowed", i+1)
		}
		l.recordFailure(ip, now)
	}

	// Next attempt should be blocked
	if ok, retry := l.check(ip, now); ok || retry <= 0 {
		t.Fatalf("expected IP to be rate limited, got ok=%v retry=%d", ok, retry)
	}

	// Another IP is unaffected
	if ok, _ := l.check("198.51.100.2", now); !ok {
		t.Fatalf("other IP should remain allowed")
	}

	// Reset clears limit
	l.reset(ip)
	if ok, _ := l.check(ip, now); !ok {
		t.Fatalf("IP should be allowed after reset")
	}

	// Verify Cloudflare / NPM header priority
	req := httptest.NewRequest("POST", "/api/auth/login", nil)
	req.RemoteAddr = "10.0.0.1:43210"
	req.Header.Set("X-Forwarded-For", "198.51.100.5, 10.0.0.1")
	req.Header.Set("CF-Connecting-IP", "203.0.113.99")
	if got := clientIP(req); got != "203.0.113.99" {
		t.Fatalf("expected CF-Connecting-IP, got %s", got)
	}
}
