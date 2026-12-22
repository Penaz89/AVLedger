package main

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path"
	"regexp"
	"strings"
	"testing"
)

func TestVersionedAssetInjectionAndSWHeaders(t *testing.T) {
	staticSub, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatalf("sub fs: %v", err)
	}

	checks := []struct {
		path string
		ext  string
		ct   string
	}{
		{"index.html", ".html", "text/html"},
		{"js/app.js", ".js", "application/javascript"},
		{"js/attachments.js", ".js", "application/javascript"},
		{"js/modules/admin.js", ".js", "application/javascript"},
		{"js/modules/certs.js", ".js", "application/javascript"},
		{"js/modules/tooling.js", ".js", "application/javascript"},
		{"js/modules/notes.js", ".js", "application/javascript"},
		{"js/modules/logbook.js", ".js", "application/javascript"},
		{"js/modules/roster.js", ".js", "application/javascript"},
		{"sw.js", ".js", "application/javascript"},
	}

	for _, c := range checks {
		rec := httptest.NewRecorder()
		serveVersionedAsset(rec, staticSub, c.path, c.ext)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: expected 200, got %d", c.path, rec.Code)
		}
		if !strings.Contains(rec.Header().Get("Content-Type"), c.ct) {
			t.Fatalf("%s: unexpected Content-Type %q", c.path, rec.Header().Get("Content-Type"))
		}
		body := rec.Body.String()
		if strings.Contains(body, "__APP_VERSION__") {
			t.Fatalf("%s: unreplaced __APP_VERSION__ placeholder found", c.path)
		}
		if !strings.Contains(body, AppVersion) {
			t.Fatalf("%s: expected AppVersion %q in output", c.path, AppVersion)
		}
		if c.path == "sw.js" && rec.Header().Get("Service-Worker-Allowed") != "/" {
			t.Fatalf("sw.js: expected Service-Worker-Allowed: / header")
		}
		if c.path == "index.html" && (strings.Contains(body, "http://") || strings.Contains(body, "https://")) {
			t.Fatalf("index.html: must not reference external third-party URLs/CDNs (GDPR zero-CDN policy)")
		}
		if c.path == "index.html" && strings.Contains(body, "<script>") {
			t.Fatalf("index.html: must not contain inline <script> blocks (required for strict CSP script-src 'self')")
		}
	}

	// Verify all precached static files in sw.js exist in embedded webFS
	expectedFiles := []string{
		"index.html",
		"manifest.json",
		"favicon.ico",
		"icon.svg",
		"icons/icon-192.png",
		"icons/wordmark-dark-480.png",
		"css/tokens.css",
		"css/shell.css",
		"css/modules.css",
		"js/theme_init.js",
		"js/app.js",
		"js/search.js",
		"js/privacy.js",
		"js/api.js",
		"js/i18n.js",
		"js/ata.js",
		"js/tools_data.js",
		"js/markdown.js",
		"js/pdf_viewer.js",
		"js/attachments.js",
		"vendor/pdfjs/pdf.min.mjs",
		"vendor/pdfjs/pdf.worker.min.mjs",
		"vendor/pdfjs/LICENSE",
		"vendor/fonts/inter-latin.woff2",
		"vendor/fonts/inter-latin-ext.woff2",
		"vendor/fonts/jetbrains-mono-latin.woff2",
		"vendor/fonts/jetbrains-mono-latin-ext.woff2",
		"vendor/fonts/OFL.txt",
		"js/modules/hub.js",
		"js/modules/logbook.js",
		"js/modules/tools.js",
		"js/modules/mel.js",
		"js/modules/notes.js",
		"js/modules/certs.js",
		"js/modules/tooling.js",
		"js/modules/roster.js",
		"js/modules/orgs.js",
		"js/modules/profile.js",
		"js/modules/admin.js",
	}
	for _, f := range expectedFiles {
		if _, err := fs.Stat(staticSub, f); err != nil {
			t.Fatalf("precached file %s missing from embedded webFS: %v", f, err)
		}
	}
}

func TestSecurityHeadersAndStrictCSP(t *testing.T) {
	base := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/override" {
			w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		}
		w.WriteHeader(http.StatusOK)
	})

	// 1. Plain HTTP (COOKIE_SECURE=false): strict CSP + headers, no HSTS
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	securityHeaders(base, false).ServeHTTP(rec, req)

	csp := rec.Header().Get("Content-Security-Policy")
	for _, want := range []string{"default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'self'", "worker-src 'self' blob:"} {
		if !strings.Contains(csp, want) {
			t.Fatalf("expected CSP to contain %q, got %q", want, csp)
		}
	}
	if strings.Contains(csp, "'unsafe-eval'") || strings.Contains(csp, "script-src 'self' 'unsafe-inline'") {
		t.Fatalf("CSP must not allow unsafe-eval or inline scripts: %q", csp)
	}
	if rec.Header().Get("Permissions-Policy") == "" || rec.Header().Get("Cross-Origin-Opener-Policy") != "same-origin" {
		t.Fatalf("missing hardened security headers: %+v", rec.Header())
	}
	if rec.Header().Get("Strict-Transport-Security") != "" {
		t.Fatalf("HSTS must NOT be set when COOKIE_SECURE=false")
	}

	// 2. HTTPS mode (COOKIE_SECURE=true): sets HSTS
	recHTTPS := httptest.NewRecorder()
	securityHeaders(base, true).ServeHTTP(recHTTPS, req)
	if !strings.Contains(recHTTPS.Header().Get("Strict-Transport-Security"), "max-age=31536000") {
		t.Fatalf("expected HSTS header when COOKIE_SECURE=true, got %q", recHTTPS.Header().Get("Strict-Transport-Security"))
	}

	// 3. Downstream handlers (e.g. attachments) can cleanly override CSP
	recOv := httptest.NewRecorder()
	securityHeaders(base, false).ServeHTTP(recOv, httptest.NewRequest(http.MethodGet, "/override", nil))
	if recOv.Header().Get("Content-Security-Policy") != "default-src 'none'; sandbox" {
		t.Fatalf("expected downstream CSP override to take effect, got %q", recOv.Header().Get("Content-Security-Policy"))
	}
}

func TestESModuleImportsAndExports(t *testing.T) {
	staticSub, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatalf("sub fs: %v", err)
	}

	exportDeclRe := regexp.MustCompile(`(?m)^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)`)
	exportListRe := regexp.MustCompile(`(?m)^export\s*\{([^}]+)\}`)
	importRe := regexp.MustCompile(`(?s)import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]`)

	exportsByFile := map[string]map[string]bool{}
	sources := map[string]string{}

	err = fs.WalkDir(staticSub, "js", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() || !strings.HasSuffix(p, ".js") {
			return walkErr
		}
		raw, err := fs.ReadFile(staticSub, p)
		if err != nil {
			return err
		}
		src := string(raw)
		sources[p] = src
		exp := map[string]bool{}
		for _, m := range exportDeclRe.FindAllStringSubmatch(src, -1) {
			exp[m[1]] = true
		}
		for _, m := range exportListRe.FindAllStringSubmatch(src, -1) {
			for _, part := range strings.Split(m[1], ",") {
				tok := strings.TrimSpace(part)
				if tok == "" {
					continue
				}
				if idx := strings.Index(tok, " as "); idx >= 0 {
					tok = strings.TrimSpace(tok[idx+4:])
				}
				exp[tok] = true
			}
		}
		exportsByFile[p] = exp
		return nil
	})
	if err != nil {
		t.Fatalf("walk js: %v", err)
	}

	for filePath, src := range sources {
		for _, m := range importRe.FindAllStringSubmatch(src, -1) {
			spec := strings.SplitN(m[2], "?", 2)[0]
			if !strings.HasPrefix(spec, ".") {
				continue
			}
			target := path.Clean(path.Join(path.Dir(filePath), spec))
			targetExports, ok := exportsByFile[target]
			if !ok {
				t.Fatalf("%s imports missing module %q (resolved %q)", filePath, m[2], target)
			}
			for _, rawSym := range strings.Split(m[1], ",") {
				sym := strings.TrimSpace(rawSym)
				if sym == "" {
					continue
				}
				if idx := strings.Index(sym, " as "); idx >= 0 {
					sym = strings.TrimSpace(sym[:idx])
				}
				if !targetExports[sym] {
					t.Fatalf("%s imports %q from %s, which does not export %q", filePath, sym, target, sym)
				}
			}
		}
	}
}
