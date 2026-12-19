package auth

import (
	"errors"
	"fmt"
	"strings"
)

// Pure-Go ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1..10).
// Zero external dependencies; renders a compact, CSP-safe inline SVG with quiet zone.

type qrVersionSpec struct {
	version    int
	totalData  int // total data codewords at Level M
	ecPerBlock int
	g1Blocks   int
	g1Data     int
	g2Blocks   int
	g2Data     int
	align      []int
}

// ISO/IEC 18004 Table 9 — ECC Level M, Versions 1..10 (up to 213 bytes in Byte mode).
var qrSpecsM = []qrVersionSpec{
	{version: 1, totalData: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, align: nil},
	{version: 2, totalData: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, align: []int{6, 18}},
	{version: 3, totalData: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, align: []int{6, 22}},
	{version: 4, totalData: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, align: []int{6, 26}},
	{version: 5, totalData: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, align: []int{6, 30}},
	{version: 6, totalData: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, align: []int{6, 34}},
	{version: 7, totalData: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, align: []int{6, 22, 38}},
	{version: 8, totalData: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: []int{6, 24, 42}},
	{version: 9, totalData: 182, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, align: []int{6, 26, 46}},
	{version: 10, totalData: 216, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, align: []int{6, 28, 50}},
}

var (
	gfExp [512]byte
	gfLog [256]byte
)

func init() {
	x := 1
	for i := 0; i < 255; i++ {
		gfExp[i] = byte(x)
		gfLog[x] = byte(i)
		x <<= 1
		if x&0x100 != 0 {
			x ^= 0x11d // QR primitive polynomial x^8 + x^4 + x^3 + x^2 + 1
		}
	}
	for i := 255; i < 512; i++ {
		gfExp[i] = gfExp[i-255]
	}
}

func gfMul(a, b byte) byte {
	if a == 0 || b == 0 {
		return 0
	}
	return gfExp[int(gfLog[a])+int(gfLog[b])]
}

func rsGeneratorPoly(degree int) []byte {
	poly := []byte{1}
	for i := 0; i < degree; i++ {
		root := gfExp[i]
		next := make([]byte, len(poly)+1)
		for j, coef := range poly {
			next[j] ^= coef
			next[j+1] ^= gfMul(coef, root)
		}
		poly = next
	}
	return poly
}

func rsComputeEC(data []byte, ecLen int) []byte {
	gen := rsGeneratorPoly(ecLen)
	rem := make([]byte, ecLen)
	for _, b := range data {
		factor := b ^ rem[0]
		copy(rem, rem[1:])
		rem[ecLen-1] = 0
		if factor != 0 {
			for j := 0; j < ecLen; j++ {
				rem[j] ^= gfMul(gen[j+1], factor)
			}
		}
	}
	return rem
}

type qrBitBuf struct {
	bits []byte // each entry 0 or 1
}

func (b *qrBitBuf) put(val uint32, n int) {
	for i := n - 1; i >= 0; i-- {
		b.bits = append(b.bits, byte((val>>uint(i))&1))
	}
}

func selectQRVersion(dataLen int) (*qrVersionSpec, error) {
	for i := range qrSpecsM {
		sp := &qrSpecsM[i]
		countBits := 8
		if sp.version >= 10 {
			countBits = 16
		}
		neededBits := 4 + countBits + dataLen*8
		if neededBits <= sp.totalData*8 {
			return sp, nil
		}
	}
	return nil, errors.New("QR payload exceeds version 10 level M capacity")
}

func encodeQRCodewords(data []byte, sp *qrVersionSpec) []byte {
	var bb qrBitBuf
	// Byte mode indicator (0100)
	bb.put(0x4, 4)
	if sp.version >= 10 {
		bb.put(uint32(len(data)), 16)
	} else {
		bb.put(uint32(len(data)), 8)
	}
	for _, b := range data {
		bb.put(uint32(b), 8)
	}

	capBits := sp.totalData * 8
	// Terminator (up to 4 zero bits)
	term := capBits - len(bb.bits)
	if term > 4 {
		term = 4
	}
	if term > 0 {
		bb.put(0, term)
	}
	// Pad to byte boundary
	if rem := len(bb.bits) % 8; rem != 0 {
		bb.put(0, 8-rem)
	}
	// Pad codewords alternating 0xEC and 0x11
	padBytes := [2]uint32{0xEC, 0x11}
	for pi := 0; len(bb.bits) < capBits; pi++ {
		bb.put(padBytes[pi&1], 8)
	}

	raw := make([]byte, sp.totalData)
	for i := 0; i < sp.totalData; i++ {
		var v byte
		for k := 0; k < 8; k++ {
			v = (v << 1) | bb.bits[i*8+k]
		}
		raw[i] = v
	}

	// Split into RS blocks & compute EC per block
	numBlocks := sp.g1Blocks + sp.g2Blocks
	dataBlocks := make([][]byte, 0, numBlocks)
	ecBlocks := make([][]byte, 0, numBlocks)
	off := 0
	for i := 0; i < sp.g1Blocks; i++ {
		blk := raw[off : off+sp.g1Data]
		off += sp.g1Data
		dataBlocks = append(dataBlocks, blk)
		ecBlocks = append(ecBlocks, rsComputeEC(blk, sp.ecPerBlock))
	}
	for i := 0; i < sp.g2Blocks; i++ {
		blk := raw[off : off+sp.g2Data]
		off += sp.g2Data
		dataBlocks = append(dataBlocks, blk)
		ecBlocks = append(ecBlocks, rsComputeEC(blk, sp.ecPerBlock))
	}

	maxDataLen := sp.g1Data
	if sp.g2Data > maxDataLen {
		maxDataLen = sp.g2Data
	}

	out := make([]byte, 0, sp.totalData+numBlocks*sp.ecPerBlock)
	for col := 0; col < maxDataLen; col++ {
		for _, blk := range dataBlocks {
			if col < len(blk) {
				out = append(out, blk[col])
			}
		}
	}
	for col := 0; col < sp.ecPerBlock; col++ {
		for _, ec := range ecBlocks {
			out = append(out, ec[col])
		}
	}
	return out
}

func qrFormatBitsM(mask int) uint32 {
	// Level M = 00
	data := uint32(mask & 7)
	rem := data << 10
	for i := 4; i >= 0; i-- {
		if (rem & (1 << uint(i+10))) != 0 {
			rem ^= 0x537 << uint(i)
		}
	}
	return ((data << 10) | rem) ^ 0x5412
}

func qrVersionBits(ver int) uint32 {
	data := uint32(ver)
	rem := data << 12
	for i := 5; i >= 0; i-- {
		if (rem & (1 << uint(i+12))) != 0 {
			rem ^= 0x1F25 << uint(i)
		}
	}
	return (data << 12) | rem
}

func buildQRBase(sp *qrVersionSpec) (modules [][]bool, isFunc [][]bool) {
	size := 17 + 4*sp.version
	modules = make([][]bool, size)
	isFunc = make([][]bool, size)
	for r := 0; r < size; r++ {
		modules[r] = make([]bool, size)
		isFunc[r] = make([]bool, size)
	}

	setFunc := func(r, c int, dark bool) {
		if r < 0 || c < 0 || r >= size || c >= size {
			return
		}
		modules[r][c] = dark
		isFunc[r][c] = true
	}

	// Timing patterns
	for i := 0; i < size; i++ {
		setFunc(6, i, i%2 == 0)
		setFunc(i, 6, i%2 == 0)
	}

	// Finder patterns + 1-module white separator
	drawFinder := func(topR, topC int) {
		for dr := -1; dr <= 7; dr++ {
			for dc := -1; dc <= 7; dc++ {
				r, c := topR+dr, topC+dc
				if r < 0 || c < 0 || r >= size || c >= size {
					continue
				}
				dark := false
				if dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 {
					if dr == 0 || dr == 6 || dc == 0 || dc == 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4) {
						dark = true
					}
				}
				setFunc(r, c, dark)
			}
		}
	}
	drawFinder(0, 0)
	drawFinder(0, size-7)
	drawFinder(size-7, 0)

	// Alignment patterns
	for i, cr := range sp.align {
		for j, cc := range sp.align {
			// Skip positions overlapping the 3 finder patterns
			if (i == 0 && j == 0) || (i == 0 && j == len(sp.align)-1) || (i == len(sp.align)-1 && j == 0) {
				continue
			}
			for dr := -2; dr <= 2; dr++ {
				for dc := -2; dc <= 2; dc++ {
					ad := dr
					if ad < 0 {
						ad = -ad
					}
					ac := dc
					if ac < 0 {
						ac = -ac
					}
					dist := ad
					if ac > dist {
						dist = ac
					}
					setFunc(cr+dr, cc+dc, dist != 1)
				}
			}
		}
	}

	// Reserve format info strips + fixed dark module
	for i := 0; i <= 8; i++ {
		setFunc(8, i, false)
		setFunc(i, 8, false)
	}
	for i := 0; i < 8; i++ {
		setFunc(8, size-1-i, false)
		setFunc(size-1-i, 8, false)
	}
	setFunc(size-8, 8, true)

	// Version information for V >= 7
	if sp.version >= 7 {
		vbits := qrVersionBits(sp.version)
		for i := 0; i < 18; i++ {
			dark := ((vbits >> uint(i)) & 1) != 0
			r := i / 3
			c := size - 11 + (i % 3)
			setFunc(r, c, dark)
			setFunc(c, r, dark)
		}
	}

	return modules, isFunc
}

func placeQRCodewords(modules, isFunc [][]bool, codewords []byte) {
	size := len(modules)
	bitIdx := 0
	totalBits := len(codewords) * 8
	upward := true

	for right := size - 1; right >= 1; right -= 2 {
		if right == 6 {
			right = 5 // skip vertical timing column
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
				dark := false
				if bitIdx < totalBits {
					b := codewords[bitIdx>>3]
					dark = ((b >> uint(7-(bitIdx&7))) & 1) != 0
					bitIdx++
				}
				modules[r][c] = dark
			}
		}
		upward = !upward
	}
}

func qrMaskBit(mask, r, c int) bool {
	switch mask {
	case 0:
		return (r+c)%2 == 0
	case 1:
		return r%2 == 0
	case 2:
		return c%3 == 0
	case 3:
		return (r+c)%3 == 0
	case 4:
		return (r/2+c/3)%2 == 0
	case 5:
		return (r*c)%2+(r*c)%3 == 0
	case 6:
		return ((r*c)%2+(r*c)%3)%2 == 0
	case 7:
		return ((r+c)%2+(r*c)%3)%2 == 0
	default:
		return false
	}
}

func writeQRFormatInfo(modules [][]bool, mask int) {
	size := len(modules)
	bits := qrFormatBitsM(mask)
	bitAt := func(pos int) bool {
		return ((bits >> uint(14-pos)) & 1) != 0
	}

	// Copy 1: around top-left finder
	for i := 0; i <= 5; i++ {
		modules[8][i] = bitAt(i)
	}
	modules[8][7] = bitAt(6)
	modules[8][8] = bitAt(7)
	modules[7][8] = bitAt(8)
	for i := 9; i <= 14; i++ {
		modules[14-i][8] = bitAt(i)
	}

	// Copy 2: bottom-left & top-right
	for i := 0; i <= 6; i++ {
		modules[size-1-i][8] = bitAt(i)
	}
	modules[size-8][8] = true // dark module
	for i := 7; i <= 14; i++ {
		modules[8][size-15+i] = bitAt(i)
	}
}

func cloneMatrix(src [][]bool) [][]bool {
	out := make([][]bool, len(src))
	for i := range src {
		out[i] = make([]bool, len(src[i]))
		copy(out[i], src[i])
	}
	return out
}

func qrPenaltyScore(m [][]bool) int {
	size := len(m)
	score := 0

	// Rule 1: adjacent modules in row/col of same color (5+ -> 3 + run-5)
	for r := 0; r < size; r++ {
		runColor := m[r][0]
		runLen := 1
		for c := 1; c < size; c++ {
			if m[r][c] == runColor {
				runLen++
			} else {
				if runLen >= 5 {
					score += 3 + (runLen - 5)
				}
				runColor = m[r][c]
				runLen = 1
			}
		}
		if runLen >= 5 {
			score += 3 + (runLen - 5)
		}
	}
	for c := 0; c < size; c++ {
		runColor := m[0][c]
		runLen := 1
		for r := 1; r < size; r++ {
			if m[r][c] == runColor {
				runLen++
			} else {
				if runLen >= 5 {
					score += 3 + (runLen - 5)
				}
				runColor = m[r][c]
				runLen = 1
			}
		}
		if runLen >= 5 {
			score += 3 + (runLen - 5)
		}
	}

	// Rule 2: 2x2 blocks of same color
	for r := 0; r < size-1; r++ {
		for c := 0; c < size-1; c++ {
			v := m[r][c]
			if v == m[r][c+1] && v == m[r+1][c] && v == m[r+1][c+1] {
				score += 3
			}
		}
	}

	// Rule 3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side
	matchFinderLike := func(seq []bool) bool {
		// 10111010000 or 00001011101
		p1 := [11]bool{true, false, true, true, true, false, true, false, false, false, false}
		p2 := [11]bool{false, false, false, false, true, false, true, true, true, false, true}
		m1, m2 := true, true
		for i := 0; i < 11; i++ {
			if seq[i] != p1[i] {
				m1 = false
			}
			if seq[i] != p2[i] {
				m2 = false
			}
		}
		return m1 || m2
	}
	var colBuf [11]bool
	for r := 0; r < size; r++ {
		for c := 0; c <= size-11; c++ {
			if matchFinderLike(m[r][c : c+11]) {
				score += 40
			}
		}
	}
	for c := 0; c < size; c++ {
		for r := 0; r <= size-11; r++ {
			for k := 0; k < 11; k++ {
				colBuf[k] = m[r+k][c]
			}
			if matchFinderLike(colBuf[:]) {
				score += 40
			}
		}
	}

	// Rule 4: balance of dark modules vs 50%
	dark := 0
	for r := 0; r < size; r++ {
		for c := 0; c < size; c++ {
			if m[r][c] {
				dark++
			}
		}
	}
	total := size * size
	k := (dark*20 - total*10)
	if k < 0 {
		k = -k
	}
	score += (k / total) * 10
	return score
}

// EncodeQRMatrix encodes arbitrary UTF-8 bytes into an ISO/IEC 18004 QR matrix (Level M).
func EncodeQRMatrix(data []byte) ([][]bool, error) {
	sp, err := selectQRVersion(dataLen(data))
	if err != nil {
		return nil, err
	}
	codewords := encodeQRCodewords(data, sp)
	base, isFunc := buildQRBase(sp)
	placeQRCodewords(base, isFunc, codewords)

	size := len(base)
	bestScore := -1
	var best [][]bool
	for mask := 0; mask < 8; mask++ {
		cand := cloneMatrix(base)
		for r := 0; r < size; r++ {
			for c := 0; c < size; c++ {
				if !isFunc[r][c] && qrMaskBit(mask, r, c) {
					cand[r][c] = !cand[r][c]
				}
			}
		}
		writeQRFormatInfo(cand, mask)
		sc := qrPenaltyScore(cand)
		if bestScore < 0 || sc < bestScore {
			bestScore = sc
			best = cand
		}
	}
	return best, nil
}

func dataLen(b []byte) int { return len(b) }

// RenderQRSVG renders text as a crisp self-contained inline SVG QR code with a 4-module white quiet zone.
func RenderQRSVG(text string) (string, error) {
	matrix, err := EncodeQRMatrix([]byte(text))
	if err != nil {
		return "", err
	}
	const quiet = 4
	size := len(matrix)
	vb := size + quiet*2

	var path strings.Builder
	for r := 0; r < size; r++ {
		c := 0
		for c < size {
			if !matrix[r][c] {
				c++
				continue
			}
			run := 1
			for c+run < size && matrix[r][c+run] {
				run++
			}
			fmt.Fprintf(&path, "M%d %dh%dv1h-%dz", c+quiet, r+quiet, run, run)
			c += run
		}
	}

	return fmt.Sprintf(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" shape-rendering="crispEdges" role="img" aria-label="2FA QR Code"><rect width="%d" height="%d" fill="#FFFFFF"/><path fill="#080C0F" d="%s"/></svg>`,
		vb, vb, vb, vb, path.String(),
	), nil
}
