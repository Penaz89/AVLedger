package auth

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"avledger/internal/db"
)

func TestTOTPRFC6238TestVectors(t *testing.T) {
	// RFC 6238 Appendix B SHA-1 test seed "12345678901234567890"
	const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	vectors := []struct {
		unix int64
		want string
	}{
		{59, "287082"},
		{1111111109, "081804"},
		{1111111111, "050471"},
		{1234567890, "005924"},
		{2000000000, "279037"},
	}
	for _, tc := range vectors {
		got, err := ComputeTOTP(secret, tc.unix/30)
		if err != nil {
			t.Fatalf("ComputeTOTP(%d): %v", tc.unix, err)
		}
		if got != tc.want {
			t.Fatalf("RFC 6238 vector t=%d: got %s, want %s", tc.unix, got, tc.want)
		}
		// VerifyTOTP accepts exact time, +/- 1 step, and rejects replay
		now := time.Unix(tc.unix, 0)
		step, ok := VerifyTOTP(secret, got, now, 0)
		if !ok || step != tc.unix/30 {
			t.Fatalf("VerifyTOTP failed for t=%d: ok=%v step=%d", tc.unix, ok, step)
		}
		if _, replayOK := VerifyTOTP(secret, got, now, step); replayOK {
			t.Fatalf("VerifyTOTP must reject replay at same step %d", step)
		}
		// +25s skew (next step window) still matches via -1 window
		if stepSkew, okSkew := VerifyTOTP(secret, got, time.Unix((tc.unix/30+1)*30+5, 0), 0); !okSkew || stepSkew != tc.unix/30 {
			t.Fatalf("VerifyTOTP +/-1 skew failed for t=%d", tc.unix)
		}
	}
}

// Independent ISO/IEC 18004 QR decoder + Reed-Solomon syndrome verifier for SVG outputs.
func decodeAndVerifyQRSVG(t *testing.T, svg string) string {
	t.Helper()
	vbRe := regexp.MustCompile(`viewBox="0 0 (\d+) (\d+)"`)
	m := vbRe.FindStringSubmatch(svg)
	if len(m) != 3 || m[1] != m[2] {
		t.Fatalf("invalid SVG viewBox in %q", svg[:min(len(svg), 120)])
	}
	vb, _ := strconv.Atoi(m[1])
	const quiet = 4
	size := vb - 2*quiet
	if size < 21 || (size-17)%4 != 0 {
		t.Fatalf("invalid QR matrix size %d", size)
	}
	ver := (size - 17) / 4
	if ver < 1 || ver > len(qrSpecsM) {
		t.Fatalf("unexpected QR version %d", ver)
	}
	sp := &qrSpecsM[ver-1]

	// Parse SVG path runs back into matrix
	pathRe := regexp.MustCompile(`d="([^"]+)"`)
	pm := pathRe.FindStringSubmatch(svg)
	if len(pm) != 2 {
		t.Fatalf("missing SVG path")
	}
	matrix := make([][]bool, size)
	for r := range matrix {
		matrix[r] = make([]bool, size)
	}
	cmdRe := regexp.MustCompile(`M(\d+) (\d+)h(\d+)v1h-\d+z`)
	for _, cm := range cmdRe.FindAllStringSubmatch(pm[1], -1) {
		x, _ := strconv.Atoi(cm[1])
		y, _ := strconv.Atoi(cm[2])
		w, _ := strconv.Atoi(cm[3])
		r := y - quiet
		c0 := x - quiet
		for dx := 0; dx < w; dx++ {
			if r < 0 || r >= size || c0+dx < 0 || c0+dx >= size {
				t.Fatalf("SVG path out of quiet-zone bounds: (%d,%d)", r, c0+dx)
			}
			matrix[r][c0+dx] = true
		}
	}

	// Verify dark module and both format info copies match
	if !matrix[size-8][8] {
		t.Fatalf("missing ISO dark module at (%d, 8)", size-8)
	}
	var fmt1, fmt2 uint32
	for i := 0; i <= 5; i++ {
		if matrix[8][i] {
			fmt1 |= 1 << uint(14-i)
		}
	}
	if matrix[8][7] {
		fmt1 |= 1 << 8
	}
	if matrix[8][8] {
		fmt1 |= 1 << 7
	}
	if matrix[7][8] {
		fmt1 |= 1 << 6
	}
	for i := 9; i <= 14; i++ {
		if matrix[14-i][8] {
			fmt1 |= 1 << uint(14-i)
		}
	}
	for i := 0; i <= 6; i++ {
		if matrix[size-1-i][8] {
			fmt2 |= 1 << uint(14-i)
		}
	}
	for i := 7; i <= 14; i++ {
		if matrix[8][size-15+i] {
			fmt2 |= 1 << uint(14-i)
		}
	}
	if fmt1 != fmt2 {
		t.Fatalf("format info copies mismatch: %015b vs %015b", fmt1, fmt2)
	}
	unmaskedFmt := fmt1 ^ 0x5412
	ecBits := (unmaskedFmt >> 13) & 3
	mask := int((unmaskedFmt >> 10) & 7)
	if ecBits != 0 { // Level M == 00
		t.Fatalf("expected ECC Level M (00), got %02b", ecBits)
	}
	if qrFormatBitsM(mask) != fmt1 {
		t.Fatalf("format BCH mismatch for mask %d", mask)
	}

	// Verify version info for V >= 7
	if ver >= 7 {
		var v1, v2 uint32
		for i := 0; i < 18; i++ {
			r := i / 3
			c := size - 11 + (i % 3)
			if matrix[r][c] {
				v1 |= 1 << uint(i)
			}
			if matrix[c][r] {
				v2 |= 1 << uint(i)
			}
		}
		if v1 != v2 || v1 != qrVersionBits(ver) {
			t.Fatalf("version %d info mismatch: v1=%018b v2=%018b want=%018b", ver, v1, v2, qrVersionBits(ver))
		}
	}

	// Reconstruct function map, unmask & read zigzag bitstream
	_, isFunc := buildQRBase(sp)
	numBlocks := sp.g1Blocks + sp.g2Blocks
	totalCodewords := sp.totalData + numBlocks*sp.ecPerBlock
	codewords := make([]byte, totalCodewords)
	bitIdx := 0
	upward := true
	for right := size - 1; right >= 1; right -= 2 {
		if right == 6 {
			right = 5
		}
		for step := 0; step < size; step++ {
			r := step
			if upward {
				r = size - 1 - step
			}
			for dx := 0; dx < 2; dx++ {
				c := right - dx
				if isFunc[r][c] {
					continue
				}
				if bitIdx < totalCodewords*8 {
					bit := matrix[r][c]
					if qrMaskBit(mask, r, c) {
						bit = !bit
					}
					if bit {
						codewords[bitIdx>>3] |= 1 << uint(7-(bitIdx&7))
					}
					bitIdx++
				}
			}
		}
		upward = !upward
	}

	// De-interleave data & EC blocks
	dataBlocks := make([][]byte, numBlocks)
	ecBlocks := make([][]byte, numBlocks)
	for i := 0; i < sp.g1Blocks; i++ {
		dataBlocks[i] = make([]byte, sp.g1Data)
		ecBlocks[i] = make([]byte, sp.ecPerBlock)
	}
	for i := 0; i < sp.g2Blocks; i++ {
		dataBlocks[sp.g1Blocks+i] = make([]byte, sp.g2Data)
		ecBlocks[sp.g1Blocks+i] = make([]byte, sp.ecPerBlock)
	}
	pos := 0
	maxDataLen := sp.g1Data
	if sp.g2Data > maxDataLen {
		maxDataLen = sp.g2Data
	}
	for col := 0; col < maxDataLen; col++ {
		for b := 0; b < numBlocks; b++ {
			if col < len(dataBlocks[b]) {
				dataBlocks[b][col] = codewords[pos]
				pos++
			}
		}
	}
	for col := 0; col < sp.ecPerBlock; col++ {
		for b := 0; b < numBlocks; b++ {
			ecBlocks[b][col] = codewords[pos]
			pos++
		}
	}

	// Verify Reed-Solomon syndromes == 0 for EVERY block at alpha^0..alpha^(ecPerBlock-1)
	var stream []byte
	for b := 0; b < numBlocks; b++ {
		full := append(append([]byte{}, dataBlocks[b]...), ecBlocks[b]...)
		for rootIdx := 0; rootIdx < sp.ecPerBlock; rootIdx++ {
			alpha := gfExp[rootIdx]
			var syn byte
			for _, coef := range full {
				syn = gfMul(syn, alpha) ^ coef
			}
			if syn != 0 {
				t.Fatalf("ver %d block %d RS syndrome[%d] = %d (want 0)", ver, b, rootIdx, syn)
			}
		}
		stream = append(stream, dataBlocks[b]...)
	}

	// Decode Byte-mode payload
	readBits := func(off, n int) int {
		v := 0
		for i := 0; i < n; i++ {
			bit := (stream[(off+i)>>3] >> uint(7-((off+i)&7))) & 1
			v = (v << 1) | int(bit)
		}
		return v
	}
	mode := readBits(0, 4)
	if mode != 4 {
		t.Fatalf("expected Byte mode (0100), got %04b", mode)
	}
	cntBits := 8
	if ver >= 10 {
		cntBits = 16
	}
	nBytes := readBits(4, cntBits)
	out := make([]byte, nBytes)
	bitOff := 4 + cntBits
	for i := 0; i < nBytes; i++ {
		out[i] = byte(readBits(bitOff+i*8, 8))
	}
	return string(out)
}

func TestQRCodeISO18004RoundTripAndReedSolomon(t *testing.T) {
	payloads := []string{
		"AVLedger", // V1
		"https://avledger.app/demo", // V2
		BuildTOTPURI("AVLedger", "eng1", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"),                                       // V5
		BuildTOTPURI("AVLedger", "mario.rossi.part66.b11.engineer", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"),            // V6
		BuildTOTPURI("AVLedger", "long_user_name_for_ver7_test_1234567890", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP") + "&digits=6&period=30", // V7+
		strings.Repeat("AVLedger-TOTP-QR-Test-", 9), // V10 (198 bytes, 16-bit byte count)
	}
	for _, want := range payloads {
		svg, err := RenderQRSVG(want)
		if err != nil {
			t.Fatalf("RenderQRSVG(%d bytes): %v", len(want), err)
		}
		got := decodeAndVerifyQRSVG(t, svg)
		if got != want {
			t.Fatalf("QR round-trip mismatch:\ngot:  %q\nwant: %q", got, want)
		}
	}
}

func TestTOTP2FAEndToEndSecurityFlows(t *testing.T) {
	conn, err := db.Open(filepath.Join(t.TempDir(), "totp_e2e.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer conn.Close()

	svc := NewService(conn, false)
	svc.DemoEnabled = true
	svc.SeedAdmin("admin", "admin1234")

	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	doJSON := func(ck *http.Cookie, method, path, body string) (*http.Response, []byte) {
		t.Helper()
		var rd io.Reader
		if body != "" {
			rd = strings.NewReader(body)
		}
		req, _ := http.NewRequest(method, srv.URL+path, rd)
		req.Header.Set("Content-Type", "application/json")
		if ck != nil {
			req.AddCookie(ck)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		return resp, raw
	}

	extractSession := func(resp *http.Response) *http.Cookie {
		for _, c := range resp.Cookies() {
			if c.Name == SessionCookieName && c.Value != "" {
				return c
			}
		}
		return nil
	}

	// Admin logs in & creates eng2fa + demo
	rAdm, _ := doJSON(nil, "POST", "/api/auth/login", `{"username":"admin","password":"admin1234"}`)
	adminCk := extractSession(rAdm)
	if adminCk == nil {
		t.Fatalf("admin login failed")
	}
	rMk1, _ := doJSON(adminCk, "POST", "/api/admin/users", `{"username":"eng2fa","password":"password123"}`)
	if rMk1.StatusCode != http.StatusCreated {
		t.Fatalf("create eng2fa: %d", rMk1.StatusCode)
	}
	var engCreated struct {
		User struct {
			ID int64 `json:"id"`
		} `json:"user"`
	}
	rMk1, bMk1 := doJSON(adminCk, "POST", "/api/admin/users", `{"username":"demo","password":"password123"}`)
	if rMk1.StatusCode != http.StatusCreated {
		t.Fatalf("create demo: %d %s", rMk1.StatusCode, string(bMk1))
	}
	_ = conn.QueryRow("SELECT id FROM users WHERE username = 'eng2fa'").Scan(&engCreated.User.ID)

	// Demo cannot enable 2FA (403)
	rDemoL, _ := doJSON(nil, "POST", "/api/auth/login", `{"username":"demo","password":"password123"}`)
	demoCk := extractSession(rDemoL)
	rDemoSet, _ := doJSON(demoCk, "POST", "/api/auth/2fa/setup", `{}`)
	if rDemoSet.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demo 2FA setup, got %d", rDemoSet.StatusCode)
	}

	// eng2fa logs in (2FA off) and starts 2FA setup
	rEngL, _ := doJSON(nil, "POST", "/api/auth/login", `{"username":"eng2fa","password":"password123"}`)
	engCk := extractSession(rEngL)
	if engCk == nil {
		t.Fatalf("eng2fa initial login failed")
	}

	rSetup, bSetup := doJSON(engCk, "POST", "/api/auth/2fa/setup", `{}`)
	if rSetup.StatusCode != http.StatusOK {
		t.Fatalf("2fa setup failed: %d %s", rSetup.StatusCode, string(bSetup))
	}
	var setupOut struct {
		Secret     string `json:"secret"`
		OTPAuthURI string `json:"otpauth_uri"`
		QRSVG      string `json:"qr_svg"`
	}
	_ = json.Unmarshal(bSetup, &setupOut)
	if len(setupOut.Secret) != 32 || !strings.HasPrefix(setupOut.OTPAuthURI, "otpauth://totp/") {
		t.Fatalf("unexpected setup payload: %+v", setupOut)
	}
	if decoded := decodeAndVerifyQRSVG(t, setupOut.QRSVG); decoded != setupOut.OTPAuthURI {
		t.Fatalf("QR SVG decoded to %q, want %q", decoded, setupOut.OTPAuthURI)
	}

	// Wrong code rejected during enable
	rBadEn, _ := doJSON(engCk, "POST", "/api/auth/2fa/enable", `{"code":"000000"}`)
	if rBadEn.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on invalid enable code, got %d", rBadEn.StatusCode)
	}

	// Enable with valid TOTP code for step (curStep - 1) so we still have curStep and curStep+1 for login tests!
	curStep := time.Now().Unix() / 30
	codePrev, _ := ComputeTOTP(setupOut.Secret, curStep-1)
	rEn, bEn := doJSON(engCk, "POST", "/api/auth/2fa/enable", fmt.Sprintf(`{"code":%q}`, codePrev))
	if rEn.StatusCode != http.StatusOK {
		t.Fatalf("enable 2FA failed: %d %s", rEn.StatusCode, string(bEn))
	}
	var enOut struct {
		Enabled       bool     `json:"enabled"`
		RecoveryCodes []string `json:"recovery_codes"`
	}
	_ = json.Unmarshal(bEn, &enOut)
	if !enOut.Enabled || len(enOut.RecoveryCodes) != 8 {
		t.Fatalf("expected 2FA enabled + 8 recovery codes, got %+v", enOut)
	}

	// Personal JSON export must NEVER leak totp_secret or recovery codes
	rExp, bExp := doJSON(engCk, "GET", "/api/auth/export/json", "")
	if rExp.StatusCode != http.StatusOK {
		t.Fatalf("export json failed: %d", rExp.StatusCode)
	}
	if strings.Contains(string(bExp), setupOut.Secret) || strings.Contains(string(bExp), enOut.RecoveryCodes[0]) {
		t.Fatalf("personal export leaked 2FA secret or recovery code!")
	}

	// Login step 1 now returns requires_2fa=true and NO session cookie
	rL1, bL1 := doJSON(nil, "POST", "/api/auth/login", `{"username":"eng2fa","password":"password123"}`)
	if rL1.StatusCode != http.StatusOK || extractSession(rL1) != nil {
		t.Fatalf("2FA login step 1 must return 200 without session cookie")
	}
	var l1Out struct {
		Requires2FA    bool   `json:"requires_2fa"`
		ChallengeToken string `json:"challenge_token"`
	}
	_ = json.Unmarshal(bL1, &l1Out)
	if !l1Out.Requires2FA || l1Out.ChallengeToken == "" {
		t.Fatalf("expected requires_2fa + challenge_token, got %+v", l1Out)
	}

	// Replay of codePrev (already consumed during enable) MUST fail with 401
	rReplay, _ := doJSON(nil, "POST", "/api/auth/login/2fa", fmt.Sprintf(`{"challenge_token":%q,"code":%q}`, l1Out.ChallengeToken, codePrev))
	if rReplay.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on replayed TOTP step, got %d", rReplay.StatusCode)
	}

	// Valid TOTP for curStep succeeds and issues session cookie
	codeCur, _ := ComputeTOTP(setupOut.Secret, curStep)
	rL2, bL2 := doJSON(nil, "POST", "/api/auth/login/2fa", fmt.Sprintf(`{"challenge_token":%q,"code":%q}`, l1Out.ChallengeToken, codeCur))
	engCk2 := extractSession(rL2)
	if rL2.StatusCode != http.StatusOK || engCk2 == nil {
		t.Fatalf("2FA login step 2 failed: status=%d body=%s", rL2.StatusCode, string(bL2))
	}

	// Recovery code login works once and cannot be reused
	rL3a, bL3a := doJSON(nil, "POST", "/api/auth/login", `{"username":"eng2fa","password":"password123"}`)
	_ = json.Unmarshal(bL3a, &l1Out)
	if rL3a.StatusCode != http.StatusOK || l1Out.ChallengeToken == "" {
		t.Fatalf("login step 1 for recovery failed")
	}
	rc0 := enOut.RecoveryCodes[0]
	rRecOK, bRecOK := doJSON(nil, "POST", "/api/auth/login/2fa", fmt.Sprintf(`{"challenge_token":%q,"code":%q}`, l1Out.ChallengeToken, strings.ToLower(rc0)))
	if rRecOK.StatusCode != http.StatusOK || extractSession(rRecOK) == nil {
		t.Fatalf("recovery code login failed: %d %s", rRecOK.StatusCode, string(bRecOK))
	}
	var recLoginOut struct {
		UsedRecoveryCode       bool `json:"used_recovery_code"`
		RemainingRecoveryCodes int  `json:"remaining_recovery_codes"`
	}
	_ = json.Unmarshal(bRecOK, &recLoginOut)
	if !recLoginOut.UsedRecoveryCode || recLoginOut.RemainingRecoveryCodes != 7 {
		t.Fatalf("unexpected recovery login out: %+v", recLoginOut)
	}

	// Reusing rc0 must fail
	rL4a, bL4a := doJSON(nil, "POST", "/api/auth/login", `{"username":"eng2fa","password":"password123"}`)
	_ = json.Unmarshal(bL4a, &l1Out)
	_ = rL4a
	rRecReuse, _ := doJSON(nil, "POST", "/api/auth/login/2fa", fmt.Sprintf(`{"challenge_token":%q,"code":%q}`, l1Out.ChallengeToken, rc0))
	if rRecReuse.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 when reusing spent recovery code, got %d", rRecReuse.StatusCode)
	}

	// Regenerate recovery codes with curStep+1 TOTP
	codeNext, _ := ComputeTOTP(setupOut.Secret, curStep+1)
	rRegen, bRegen := doJSON(engCk2, "POST", "/api/auth/2fa/recovery-codes", fmt.Sprintf(`{"password":"password123","code":%q}`, codeNext))
	if rRegen.StatusCode != http.StatusOK {
		t.Fatalf("regen recovery codes failed: %d %s", rRegen.StatusCode, string(bRegen))
	}
	var regenOut struct {
		RecoveryCodes []string `json:"recovery_codes"`
	}
	_ = json.Unmarshal(bRegen, &regenOut)
	if len(regenOut.RecoveryCodes) != 8 {
		t.Fatalf("expected 8 new recovery codes, got %+v", regenOut)
	}

	// Admin emergency reset-2fa disables 2FA and invalidates engCk2
	rAdmReset, _ := doJSON(adminCk, "POST", fmt.Sprintf("/api/admin/users/%d/reset-2fa", engCreated.User.ID), `{}`)
	if rAdmReset.StatusCode != http.StatusOK {
		t.Fatalf("admin reset-2fa failed: %d", rAdmReset.StatusCode)
	}
	rMeOld, _ := doJSON(engCk2, "GET", "/api/auth/me", "")
	if rMeOld.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected old session revoked after admin reset-2fa, got %d", rMeOld.StatusCode)
	}

	// eng2fa can now log in directly without 2FA
	rDirect, _ := doJSON(nil, "POST", "/api/auth/login", `{"username":"eng2fa","password":"password123"}`)
	engCk3 := extractSession(rDirect)
	if rDirect.StatusCode != http.StatusOK || engCk3 == nil {
		t.Fatalf("expected direct login after admin reset-2fa")
	}

	// Re-enable and verify self-disable requires valid password + code
	_, bSetup2 := doJSON(engCk3, "POST", "/api/auth/2fa/setup", `{}`)
	_ = json.Unmarshal(bSetup2, &setupOut)
	codeRe, _ := ComputeTOTP(setupOut.Secret, time.Now().Unix()/30)
	rEn2, bEn2 := doJSON(engCk3, "POST", "/api/auth/2fa/enable", fmt.Sprintf(`{"code":%q}`, codeRe))
	if rEn2.StatusCode != http.StatusOK {
		t.Fatalf("re-enable 2FA failed: %d %s", rEn2.StatusCode, string(bEn2))
	}
	_ = json.Unmarshal(bEn2, &enOut)

	rDisBadPW, _ := doJSON(engCk3, "POST", "/api/auth/2fa/disable", fmt.Sprintf(`{"password":"wrong","code":%q}`, enOut.RecoveryCodes[0]))
	if rDisBadPW.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password during disable, got %d", rDisBadPW.StatusCode)
	}
	rDisOK, _ := doJSON(engCk3, "POST", "/api/auth/2fa/disable", fmt.Sprintf(`{"password":"password123","code":%q}`, enOut.RecoveryCodes[0]))
	if rDisOK.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on valid disable with recovery code, got %d", rDisOK.StatusCode)
	}
}
