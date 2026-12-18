package search

import "testing"

func TestParseTokens(t *testing.T) {
	tests := []struct {
		raw  string
		want []Token
	}{
		{
			raw:  "torque",
			want: []Token{{Value: "torque"}},
		},
		{
			raw:  "  A320   torque   mlg ",
			want: []Token{{Value: "A320"}, {Value: "torque"}, {Value: "mlg"}},
		},
		{
			raw:  `"main wheel" A320`,
			want: []Token{{Value: "main wheel", Quoted: true}, {Value: "A320"}},
		},
		{
			raw:  `"unclosed phrase`,
			want: []Token{{Value: "unclosed phrase", Quoted: true}},
		},
		{
			raw:  "ATA 32 wheel",
			want: []Token{{Value: "32", IsATA: true}, {Value: "wheel"}},
		},
		{
			raw:  "ata32-41 torque",
			want: []Token{{Value: "32-41", IsATA: true}, {Value: "torque"}},
		},
		{
			raw:  `"ATA 32" wheel`,
			want: []Token{{Value: "ATA 32", Quoted: true}, {Value: "wheel"}},
		},
		{
			raw:  "ATA only",
			want: []Token{{Value: "ATA"}, {Value: "only"}},
		},
		{
			raw:  "A320 a320 TORQUE torque",
			want: []Token{{Value: "A320"}, {Value: "TORQUE"}},
		},
	}

	for _, tc := range tests {
		got := Parse(tc.raw)
		if len(got) != len(tc.want) {
			t.Fatalf("Parse(%q) len=%d want=%d (%+v)", tc.raw, len(got), len(tc.want), got)
		}
		for i := range got {
			if got[i] != tc.want[i] {
				t.Fatalf("Parse(%q)[%d] = %+v, want %+v", tc.raw, i, got[i], tc.want[i])
			}
		}
	}

	// Token cap check
	many := Parse("one two three four five six seven eight nine ten")
	if len(many) != MaxTokens {
		t.Fatalf("expected cap %d, got %d", MaxTokens, len(many))
	}
}

func TestMatchFields(t *testing.T) {
	toks := Parse("A320 torque")
	if !MatchFields(toks, "32", "MLG Wheel Torque", "A320-214") {
		t.Fatal("expected cross-field AND match")
	}
	if MatchFields(toks, "32", "MLG Wheel Check", "A320-214") {
		t.Fatal("expected mismatch when second token absent")
	}

	ataToks := Parse("ATA 32 wheel")
	if !MatchFields(ataToks, "32", "MLG wheel change") {
		t.Fatal("expected ATA 32 match on ata='32'")
	}
	if !MatchFields(ataToks, "32-41", "MLG wheel change") {
		t.Fatal("expected ATA 32 match on ata='32-41'")
	}
	if MatchFields(ataToks, "27", "Wheel pressure 320 psi") {
		t.Fatal("expected ATA 32 NOT to false-match '320 psi' when ata='27'")
	}

	quoted := Parse(`"main wheel" A320`)
	if !MatchFields(quoted, "32", "Replace main wheel assy", "A320") {
		t.Fatal("expected quoted exact phrase match")
	}
	if MatchFields(quoted, "32", "Main landing gear wheel", "A320") {
		t.Fatal("expected quoted exact phrase to reject non-adjacent words")
	}
}
