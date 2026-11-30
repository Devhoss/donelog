package api

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	resetRequestLimit     = 5
	resetConfirmIPLimit   = 10
	resetConfirmUserLimit = 10
	resetConfirmCodeLimit = 5
	resetRateWindow       = 15 * time.Minute
	maxRateLimiterEntries = 4096
)

type rateWindow struct {
	start time.Time
	count int
}

type rateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	now     func() time.Time
	entries map[string]rateWindow
}

func newRateLimiter(limit int, window time.Duration, now func() time.Time) *rateLimiter {
	return &rateLimiter{limit: limit, window: window, now: now, entries: make(map[string]rateWindow)}
}

func (l *rateLimiter) Allow(key string) bool {
	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()
	window, ok := l.entries[key]
	if !ok && len(l.entries) >= maxRateLimiterEntries {
		for existing, window := range l.entries {
			if now.Sub(window.start) >= l.window {
				delete(l.entries, existing)
			}
		}
		if len(l.entries) >= maxRateLimiterEntries {
			return false
		}
	}
	if !ok || now.Sub(window.start) >= l.window {
		l.entries[key] = rateWindow{start: now, count: 1}
		return true
	}
	window.count++
	l.entries[key] = window
	return window.count <= l.limit
}

func parseTrustedProxies(raw string) ([]*net.IPNet, error) {
	var proxies []*net.IPNet
	for _, part := range strings.Split(raw, ",") {
		value := strings.TrimSpace(part)
		if value == "" {
			continue
		}
		if ip := net.ParseIP(value); ip != nil {
			bits := 128
			if ip.To4() != nil {
				bits = 32
			}
			proxies = append(proxies, &net.IPNet{IP: ip, Mask: net.CIDRMask(bits, bits)})
			continue
		}
		_, network, err := net.ParseCIDR(value)
		if err != nil {
			return nil, fmt.Errorf("invalid trusted proxy %q", value)
		}
		proxies = append(proxies, network)
	}
	return proxies, nil
}

func trustedProxy(ip net.IP, proxies []*net.IPNet) bool {
	for _, network := range proxies {
		if network.Contains(ip) {
			return true
		}
	}
	return false
}

func (a *API) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = strings.Trim(r.RemoteAddr, "[]")
	}
	peer := net.ParseIP(host)
	if peer == nil || !trustedProxy(peer, a.trustedProxies) {
		return host
	}
	forwarded := strings.Join(r.Header.Values("X-Forwarded-For"), ",")
	if strings.TrimSpace(forwarded) == "" {
		return peer.String()
	}
	parts := strings.Split(forwarded, ",")
	client := peer
	for i := len(parts) - 1; i >= 0; i-- {
		ip := net.ParseIP(strings.TrimSpace(parts[i]))
		if ip == nil {
			return peer.String()
		}
		client = ip
		if !trustedProxy(ip, a.trustedProxies) {
			return ip.String()
		}
	}
	return client.String()
}

func trustedProxiesFromEnv() ([]*net.IPNet, error) {
	return parseTrustedProxies(os.Getenv("DONELOG_TRUSTED_PROXIES"))
}
