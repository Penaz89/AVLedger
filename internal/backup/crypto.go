package backup

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/binary"
	"fmt"
	"io"
	"os"

	"golang.org/x/crypto/scrypt"
)

const (
	encMagic          = "AVLE1" // 5 bytes
	encSaltLen        = 16
	encNonceLen       = 12
	encChunkSize      = 64 * 1024 // 64 KB plaintext chunks -> constant low RAM usage
	encScryptN        = 1 << 15   // 32768
	encScryptR        = 8
	encScryptP        = 1
	encMaxCipherChunk = encChunkSize + 64
)

func deriveBackupKey(passphrase string, salt []byte) ([]byte, error) {
	return scrypt.Key([]byte(passphrase), salt, encScryptN, encScryptR, encScryptP, 32)
}

func chunkNonce(baseNonce []byte, idx uint64) []byte {
	nonce := make([]byte, encNonceLen)
	copy(nonce, baseNonce)
	var seq [8]byte
	binary.BigEndian.PutUint64(seq[:], idx)
	for i := 0; i < 8; i++ {
		nonce[encNonceLen-8+i] ^= seq[i]
	}
	return nonce
}

func chunkAAD(idx uint64, final bool) []byte {
	var aad [5 + 8 + 1]byte
	copy(aad[:5], encMagic)
	binary.BigEndian.PutUint64(aad[5:13], idx)
	if final {
		aad[13] = 1
	}
	return aad[:]
}

func isEncryptedBackupFile(filePath string) bool {
	f, err := os.Open(filePath)
	if err != nil {
		return false
	}
	defer f.Close()
	buf := make([]byte, len(encMagic))
	n, err := io.ReadFull(f, buf)
	return err == nil && n == len(encMagic) && string(buf) == encMagic
}

// encryptFileStreaming encrypts srcPath into dstPath using chunked AES-256-GCM + scrypt KDF.
func encryptFileStreaming(srcPath, dstPath, passphrase string) error {
	if passphrase == "" {
		return fmt.Errorf("passphrase di cifratura mancante")
	}

	in, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer in.Close()

	salt := make([]byte, encSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	baseNonce := make([]byte, encNonceLen)
	if _, err := rand.Read(baseNonce); err != nil {
		return err
	}

	key, err := deriveBackupKey(passphrase, salt)
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}

	out, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	ok := false
	defer func() {
		_ = out.Close()
		if !ok {
			_ = os.Remove(dstPath)
		}
	}()

	// Write header: magic (5) + salt (16) + baseNonce (12)
	if _, err := out.Write([]byte(encMagic)); err != nil {
		return err
	}
	if _, err := out.Write(salt); err != nil {
		return err
	}
	if _, err := out.Write(baseNonce); err != nil {
		return err
	}

	buf := make([]byte, encChunkSize)
	var chunkIdx uint64
	var lenHdr [4]byte

	for {
		n, readErr := io.ReadFull(in, buf)
		if readErr != nil && readErr != io.EOF && readErr != io.ErrUnexpectedEOF {
			return readErr
		}
		isFinal := readErr == io.EOF || readErr == io.ErrUnexpectedEOF

		ct := gcm.Seal(nil, chunkNonce(baseNonce, chunkIdx), buf[:n], chunkAAD(chunkIdx, isFinal))
		binary.BigEndian.PutUint32(lenHdr[:], uint32(len(ct)))
		if _, err := out.Write(lenHdr[:]); err != nil {
			return err
		}
		if _, err := out.Write(ct); err != nil {
			return err
		}

		chunkIdx++
		if isFinal {
			break
		}
	}

	if err := out.Close(); err != nil {
		return err
	}
	ok = true
	return nil
}

// decryptFileStreaming decrypts an AVLE1 encrypted backup file into dstPath.
func decryptFileStreaming(srcPath, dstPath, passphrase string) error {
	if passphrase == "" {
		return fmt.Errorf("backup cifrato: inserisci la passphrase di decifratura")
	}

	in, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer in.Close()

	hdr := make([]byte, len(encMagic)+encSaltLen+encNonceLen)
	if _, err := io.ReadFull(in, hdr); err != nil {
		return fmt.Errorf("file cifrato corrotto o incompleto")
	}
	if !bytes.Equal(hdr[:len(encMagic)], []byte(encMagic)) {
		return fmt.Errorf("formato file cifrato non riconosciuto")
	}
	salt := hdr[len(encMagic) : len(encMagic)+encSaltLen]
	baseNonce := hdr[len(encMagic)+encSaltLen:]

	key, err := deriveBackupKey(passphrase, salt)
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}

	out, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	ok := false
	defer func() {
		_ = out.Close()
		if !ok {
			_ = os.Remove(dstPath)
		}
	}()

	var chunkIdx uint64
	var lenHdr [4]byte

	for {
		_, err := io.ReadFull(in, lenHdr[:])
		if err == io.EOF {
			return fmt.Errorf("file cifrato troncato (manca blocco finale)")
		}
		if err != nil {
			return fmt.Errorf("file cifrato corrotto")
		}
		ctLen := binary.BigEndian.Uint32(lenHdr[:])
		if ctLen < uint32(gcm.Overhead()) || ctLen > encMaxCipherChunk {
			return fmt.Errorf("blocco cifrato non valido")
		}

		ct := make([]byte, ctLen)
		if _, err := io.ReadFull(in, ct); err != nil {
			return fmt.Errorf("file cifrato troncato")
		}

		nonce := chunkNonce(baseNonce, chunkIdx)
		// Try non-final AAD first; if that fails, verify final AAD (and ensure EOF follows)
		pt, decErr := gcm.Open(nil, nonce, ct, chunkAAD(chunkIdx, false))
		isFinal := false
		if decErr != nil {
			pt, decErr = gcm.Open(nil, nonce, ct, chunkAAD(chunkIdx, true))
			if decErr != nil {
				return fmt.Errorf("passphrase errata o file cifrato danneggiato")
			}
			isFinal = true
		}

		if len(pt) > 0 {
			if _, err := out.Write(pt); err != nil {
				return err
			}
		}

		chunkIdx++
		if isFinal {
			// Verify no unexpected trailing bytes after final authenticated block
			var extra [1]byte
			if n, _ := in.Read(extra[:]); n > 0 {
				return fmt.Errorf("file cifrato contiene dati extra dopo il blocco finale")
			}
			break
		}
	}

	if err := out.Close(); err != nil {
		return err
	}
	ok = true
	return nil
}
