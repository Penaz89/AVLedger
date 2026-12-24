package backup

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"time"
)

const emptySHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

type S3Config struct {
	Endpoint  string
	Bucket    string
	Region    string
	AccessKey string
	SecretKey string
	Prefix    string
}

type S3Object struct {
	Key          string `json:"key"`
	Name         string `json:"name"`
	SizeBytes    int64  `json:"size_bytes"`
	LastModified string `json:"last_modified"`
	Encrypted    bool   `json:"encrypted"`
}

type s3Client struct {
	cfg        S3Config
	baseURL    *url.URL
	httpClient *http.Client
}

func newS3Client(cfg S3Config, httpClient *http.Client) (*s3Client, error) {
	ep := strings.TrimSpace(cfg.Endpoint)
	if ep == "" {
		return nil, fmt.Errorf("endpoint S3 mancante")
	}
	if !strings.HasPrefix(ep, "https://") && !strings.HasPrefix(ep, "http://") {
		ep = "https://" + ep
	}
	u, err := url.Parse(ep)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return nil, fmt.Errorf("endpoint S3 non valido")
	}
	u.Scheme = strings.ToLower(u.Scheme)
	u.Host = normalizeS3Host(u.Scheme, u.Host)
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawQuery = ""
	u.Fragment = ""

	bucket := strings.Trim(strings.TrimSpace(cfg.Bucket), "/")
	if bucket == "" || strings.ContainsAny(bucket, "/\\ \t\r\n") {
		return nil, fmt.Errorf("nome bucket S3 non valido")
	}
	if strings.TrimSpace(cfg.AccessKey) == "" || strings.TrimSpace(cfg.SecretKey) == "" {
		return nil, fmt.Errorf("credenziali S3 (Access Key / Secret Key) mancanti")
	}

	region := strings.TrimSpace(cfg.Region)
	if region == "" {
		region = "auto"
	}

	cfg.Endpoint = u.String()
	cfg.Bucket = bucket
	cfg.Region = region
	cfg.Prefix = normalizeS3Prefix(cfg.Prefix)

	if httpClient == nil {
		httpClient = &http.Client{Timeout: 10 * time.Minute}
	}
	return &s3Client{cfg: cfg, baseURL: u, httpClient: httpClient}, nil
}

func normalizeS3Host(scheme, rawHost string) string {
	h, port, err := net.SplitHostPort(rawHost)
	if err != nil {
		return strings.ToLower(rawHost)
	}
	h = strings.ToLower(h)
	if (scheme == "https" && port == "443") || (scheme == "http" && port == "80") {
		if strings.Contains(h, ":") {
			return "[" + h + "]"
		}
		return h
	}
	return net.JoinHostPort(h, port)
}

func normalizeS3Prefix(raw string) string {
	s := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	s = strings.Trim(s, "/")
	if s == "" {
		return ""
	}
	return s + "/"
}

func awsURIEncode(s string, encodeSlash bool) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		isUnreserved := (c >= 'A' && c <= 'Z') ||
			(c >= 'a' && c <= 'z') ||
			(c >= '0' && c <= '9') ||
			c == '-' || c == '_' || c == '.' || c == '~'
		if isUnreserved || (!encodeSlash && c == '/') {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

func hmacSHA256(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte(data))
	return mac.Sum(nil)
}

func sha256HexString(data string) string {
	sum := sha256.Sum256([]byte(data))
	return hex.EncodeToString(sum[:])
}

func (c *s3Client) buildObjectURL(key string, query url.Values) (string, string) {
	basePath := c.baseURL.Path
	rawPath := basePath + "/" + c.cfg.Bucket
	if key != "" {
		rawPath += "/" + strings.TrimPrefix(key, "/")
	}
	canonicalURI := awsURIEncode(rawPath, false)
	if !strings.HasPrefix(canonicalURI, "/") {
		canonicalURI = "/" + canonicalURI
	}

	fullURL := fmt.Sprintf("%s://%s%s", c.baseURL.Scheme, c.baseURL.Host, canonicalURI)
	if len(query) > 0 {
		fullURL += "?" + canonicalQueryString(query)
	}
	return fullURL, canonicalURI
}

func canonicalQueryString(q url.Values) string {
	if len(q) == 0 {
		return ""
	}
	type kv struct{ k, v string }
	var pairs []kv
	for k, vals := range q {
		ek := awsURIEncode(k, true)
		if len(vals) == 0 {
			pairs = append(pairs, kv{ek, ""})
			continue
		}
		for _, v := range vals {
			pairs = append(pairs, kv{ek, awsURIEncode(v, true)})
		}
	}
	sort.Slice(pairs, func(i, j int) bool {
		if pairs[i].k != pairs[j].k {
			return pairs[i].k < pairs[j].k
		}
		return pairs[i].v < pairs[j].v
	})
	parts := make([]string, len(pairs))
	for i, p := range pairs {
		parts[i] = p.k + "=" + p.v
	}
	return strings.Join(parts, "&")
}

func (c *s3Client) signRequest(req *http.Request, canonicalURI string, query url.Values, payloadHash string, now time.Time) {
	if payloadHash == "" {
		payloadHash = emptySHA256
	}
	amzDate := now.UTC().Format("20060102T150405Z")
	dateStamp := now.UTC().Format("20060102")

	req.Header.Set("Host", req.Host)
	req.Header.Set("X-Amz-Date", amzDate)
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)

	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n",
		strings.ToLower(req.Host), payloadHash, amzDate)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"

	canonicalReq := strings.Join([]string{
		req.Method,
		canonicalURI,
		canonicalQueryString(query),
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, c.cfg.Region)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256HexString(canonicalReq),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+c.cfg.SecretKey), dateStamp)
	kRegion := hmacSHA256(kDate, c.cfg.Region)
	kService := hmacSHA256(kRegion, "s3")
	kSigning := hmacSHA256(kService, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		c.cfg.AccessKey, credentialScope, signedHeaders, signature,
	)
	req.Header.Set("Authorization", authHeader)
}

func formatS3Error(action string, resp *http.Response) error {
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	var xmlErr struct {
		Code    string `xml:"Code"`
		Message string `xml:"Message"`
	}
	if xml.Unmarshal(body, &xmlErr) == nil && (xmlErr.Code != "" || xmlErr.Message != "") {
		msg := xmlErr.Code
		if xmlErr.Message != "" {
			msg += ": " + xmlErr.Message
		}
		return fmt.Errorf("S3 %s fallito (HTTP %d · %s)", action, resp.StatusCode, msg)
	}
	return fmt.Errorf("S3 %s fallito (HTTP %d)", action, resp.StatusCode)
}

type listBucketResultXML struct {
	Contents []struct {
		Key          string `xml:"Key"`
		LastModified string `xml:"LastModified"`
		Size         int64  `xml:"Size"`
	} `xml:"Contents"`
	IsTruncated           bool   `xml:"IsTruncated"`
	NextContinuationToken string `xml:"NextContinuationToken"`
}

func (c *s3Client) TestConnection(ctx context.Context) error {
	q := url.Values{}
	q.Set("list-type", "2")
	q.Set("max-keys", "1")
	if c.cfg.Prefix != "" {
		q.Set("prefix", c.cfg.Prefix)
	}

	fullURL, canonicalURI := c.buildObjectURL("", q)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
	if err != nil {
		return err
	}
	c.signRequest(req, canonicalURI, q, emptySHA256, time.Now())

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("connessione S3 fallita: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return formatS3Error("test connessione", resp)
	}
	return nil
}

func (c *s3Client) ListBackups(ctx context.Context) ([]S3Object, error) {
	var all []S3Object
	continuation := ""

	for page := 0; page < 10; page++ {
		q := url.Values{}
		q.Set("list-type", "2")
		q.Set("max-keys", "500")
		if c.cfg.Prefix != "" {
			q.Set("prefix", c.cfg.Prefix)
		}
		if continuation != "" {
			q.Set("continuation-token", continuation)
		}

		fullURL, canonicalURI := c.buildObjectURL("", q)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
		if err != nil {
			return nil, err
		}
		c.signRequest(req, canonicalURI, q, emptySHA256, time.Now())

		resp, err := c.httpClient.Do(req)
		if err != nil {
			return nil, fmt.Errorf("errore elenco backup S3: %w", err)
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			err = formatS3Error("list", resp)
			resp.Body.Close()
			return nil, err
		}
		var parsed listBucketResultXML
		decErr := xml.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&parsed)
		resp.Body.Close()
		if decErr != nil {
			return nil, fmt.Errorf("risposta XML S3 non valida: %w", decErr)
		}

		for _, item := range parsed.Contents {
			name := strings.TrimPrefix(item.Key, c.cfg.Prefix)
			if !validCloudBackupName.MatchString(name) {
				continue
			}
			all = append(all, S3Object{
				Key:          item.Key,
				Name:         name,
				SizeBytes:    item.Size,
				LastModified: item.LastModified,
				Encrypted:    strings.HasSuffix(name, ".enc"),
			})
		}

		if !parsed.IsTruncated || parsed.NextContinuationToken == "" {
			break
		}
		continuation = parsed.NextContinuationToken
	}

	sort.Slice(all, func(i, j int) bool {
		if all[i].LastModified != all[j].LastModified {
			return all[i].LastModified > all[j].LastModified
		}
		return all[i].Name > all[j].Name
	})
	return all, nil
}

func (c *s3Client) PutFile(ctx context.Context, key, filePath, contentType string) (int64, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return 0, err
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		return 0, err
	}

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return 0, fmt.Errorf("calcolo checksum upload S3 fallito: %w", err)
	}
	payloadHash := hex.EncodeToString(h.Sum(nil))
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, err
	}

	fullURL, canonicalURI := c.buildObjectURL(key, nil)
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, fullURL, f)
	if err != nil {
		return 0, err
	}
	req.ContentLength = st.Size()
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	c.signRequest(req, canonicalURI, nil, payloadHash, time.Now())

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, fmt.Errorf("upload S3 fallito: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, formatS3Error("upload", resp)
	}
	return st.Size(), nil
}

func (c *s3Client) GetFile(ctx context.Context, key, destPath string, maxBytes int64) (int64, error) {
	fullURL, canonicalURI := c.buildObjectURL(key, nil)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
	if err != nil {
		return 0, err
	}
	c.signRequest(req, canonicalURI, nil, emptySHA256, time.Now())

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, fmt.Errorf("download S3 fallito: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, formatS3Error("download", resp)
	}

	out, err := os.OpenFile(destPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return 0, err
	}
	written, copyErr := io.Copy(out, io.LimitReader(resp.Body, maxBytes+1))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(destPath)
		return 0, fmt.Errorf("errore scrittura file scaricato da S3")
	}
	if written > maxBytes {
		_ = os.Remove(destPath)
		return 0, fmt.Errorf("file remoto troppo grande (max %d MB)", maxBytes>>20)
	}
	return written, nil
}

func (c *s3Client) DeleteObject(ctx context.Context, key string) error {
	fullURL, canonicalURI := c.buildObjectURL(key, nil)
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, fullURL, nil)
	if err != nil {
		return err
	}
	c.signRequest(req, canonicalURI, nil, emptySHA256, time.Now())

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("eliminazione S3 fallita: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return formatS3Error("delete", resp)
	}
	return nil
}
