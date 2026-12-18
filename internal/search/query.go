package search

import (
	"strings"
	"unicode"
)

// MaxTokens limits the number of parsed search tokens to bound SQL query size.
const MaxTokens = 8

// Token represents one AND-ed term parsed from a user search query.
type Token struct {
	Value  string
	Quoted bool
	IsATA  bool
}

// isATACode reports whether s looks like an ATA 100 chapter/subchapter code:
// "32", "32-41", or "32-41-11".
func isATACode(s string) bool {
	if len(s) != 2 && len(s) != 5 && len(s) != 8 {
		return false
	}
	isDigit := func(b byte) bool { return b >= '0' && b <= '9' }
	if !isDigit(s[0]) || !isDigit(s[1]) {
		return false
	}
	if len(s) == 2 {
		return true
	}
	if s[2] != '-' || !isDigit(s[3]) || !isDigit(s[4]) {
		return false
	}
	if len(s) == 5 {
		return true
	}
	return s[5] == '-' && isDigit(s[6]) && isDigit(s[7])
}

// Parse splits a raw user search query into AND-ed tokens.
//   - Double-quoted segments ("main wheel") stay intact as a single exact phrase.
//   - Unquoted words split on whitespace.
//   - Unquoted "ATA 32", "ATA32", "ATA 32-41" fold into smart ATA tokens.
//   - Duplicate tokens are collapsed and the result is capped at MaxTokens.
func Parse(raw string) []Token {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil
	}

	var rawTokens []Token
	runes := []rune(s)
	n := len(runes)
	for i := 0; i < n; {
		for i < n && unicode.IsSpace(runes[i]) {
			i++
		}
		if i >= n {
			break
		}
		if runes[i] == '"' {
			i++
			start := i
			for i < n && runes[i] != '"' {
				i++
			}
			val := strings.TrimSpace(string(runes[start:i]))
			if i < n && runes[i] == '"' {
				i++
			}
			if val != "" {
				rawTokens = append(rawTokens, Token{Value: val, Quoted: true})
			}
			continue
		}
		start := i
		for i < n && !unicode.IsSpace(runes[i]) && runes[i] != '"' {
			i++
		}
		val := string(runes[start:i])
		if val != "" {
			rawTokens = append(rawTokens, Token{Value: val})
		}
	}

	out := make([]Token, 0, len(rawTokens))
	seen := make(map[string]struct{}, len(rawTokens))
	push := func(tok Token) {
		if len(out) >= MaxTokens {
			return
		}
		key := "T:" + strings.ToLower(tok.Value)
		if tok.IsATA {
			key = "A:" + strings.ToLower(tok.Value)
		}
		if _, dup := seen[key]; dup {
			return
		}
		seen[key] = struct{}{}
		out = append(out, tok)
	}

	for i := 0; i < len(rawTokens); i++ {
		tok := rawTokens[i]
		if !tok.Quoted && strings.EqualFold(tok.Value, "ata") && i+1 < len(rawTokens) && !rawTokens[i+1].Quoted && isATACode(rawTokens[i+1].Value) {
			push(Token{Value: rawTokens[i+1].Value, IsATA: true})
			i++
			continue
		}
		if !tok.Quoted && len(tok.Value) > 3 && strings.EqualFold(tok.Value[:3], "ata") && isATACode(tok.Value[3:]) {
			push(Token{Value: tok.Value[3:], IsATA: true})
			continue
		}
		push(tok)
	}
	return out
}

// EscapeLike escapes SQLite LIKE metacharacters (\, %, _) for use with ESCAPE '\'.
func EscapeLike(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

func appendTokenSQL(tok Token, textCols []string, ataCol string, extraLikeExprs []string) (string, []any) {
	var parts []string
	var args []any

	if tok.IsATA {
		code := tok.Value
		escCode := EscapeLike(code)
		if ataCol != "" {
			parts = append(parts, ataCol+" = ?", ataCol+" LIKE ? ESCAPE '\\'")
			args = append(args, code, escCode+"-%")
		}
		ataSpacePat := "%ATA " + escCode + "%"
		ataTightPat := "%ATA" + escCode + "%"
		subchapter := strings.Contains(code, "-")
		subPat := "%" + escCode + "%"

		for _, col := range textCols {
			parts = append(parts, col+" LIKE ? ESCAPE '\\'", col+" LIKE ? ESCAPE '\\'")
			args = append(args, ataSpacePat, ataTightPat)
			if subchapter {
				parts = append(parts, col+" LIKE ? ESCAPE '\\'")
				args = append(args, subPat)
			}
		}
		for _, expr := range extraLikeExprs {
			parts = append(parts, expr, expr)
			args = append(args, ataSpacePat, ataTightPat)
			if subchapter {
				parts = append(parts, expr)
				args = append(args, subPat)
			}
		}
	} else {
		pat := "%" + EscapeLike(tok.Value) + "%"
		if ataCol != "" {
			parts = append(parts, ataCol+" LIKE ? ESCAPE '\\'")
			args = append(args, pat)
		}
		for _, col := range textCols {
			parts = append(parts, col+" LIKE ? ESCAPE '\\'")
			args = append(args, pat)
		}
		for _, expr := range extraLikeExprs {
			parts = append(parts, expr)
			args = append(args, pat)
		}
	}

	if len(parts) == 0 {
		return "1=1", nil
	}
	return "(" + strings.Join(parts, " OR ") + ")", args
}

// BuildSQLWhere constructs an AND-of-ORs SQL WHERE predicate across textCols,
// an optional ataCol, and optional extra LIKE expressions (each containing a
// single `?` parameter, e.g. an EXISTS subquery over attachment filenames).
func BuildSQLWhere(tokens []Token, textCols []string, ataCol string, extraLikeExprs ...string) (string, []any) {
	if len(tokens) == 0 {
		return "", nil
	}
	clauses := make([]string, 0, len(tokens))
	var args []any
	for _, tok := range tokens {
		c, a := appendTokenSQL(tok, textCols, ataCol, extraLikeExprs)
		clauses = append(clauses, c)
		args = append(args, a...)
	}
	return "(" + strings.Join(clauses, " AND ") + ")", args
}

// BuildAnyTokenSQL builds an OR predicate matching at least one token against a
// single column (useful for selecting the best matching attachment badge).
func BuildAnyTokenSQL(tokens []Token, col string) (string, []any) {
	if len(tokens) == 0 {
		return "1=0", nil
	}
	clauses := make([]string, 0, len(tokens))
	var args []any
	for _, tok := range tokens {
		c, a := appendTokenSQL(tok, []string{col}, "", nil)
		clauses = append(clauses, c)
		args = append(args, a...)
	}
	return "(" + strings.Join(clauses, " OR ") + ")", args
}

// MatchFields evaluates parsed tokens against in-memory text fields using the
// same AND semantics as BuildSQLWhere.
func MatchFields(tokens []Token, ataValue string, fields ...string) bool {
	if len(tokens) == 0 {
		return true
	}
	ataLower := strings.ToLower(strings.TrimSpace(ataValue))
	hay := strings.ToLower(strings.Join(fields, " "))

	for _, tok := range tokens {
		valLower := strings.ToLower(tok.Value)
		if tok.IsATA {
			if ataLower != "" && (ataLower == valLower || strings.HasPrefix(ataLower, valLower+"-")) {
				continue
			}
			if strings.Contains(hay, "ata "+valLower) || strings.Contains(hay, "ata"+valLower) {
				continue
			}
			if strings.Contains(valLower, "-") && strings.Contains(hay, valLower) {
				continue
			}
			return false
		}
		if ataLower != "" && strings.Contains(ataLower, valLower) {
			continue
		}
		if !strings.Contains(hay, valLower) {
			return false
		}
	}
	return true
}
