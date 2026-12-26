package protocol

import (
	"encoding/binary"
	"testing"
)

// TestFrameSize requires the exact configured length and validates the entire payload.
func TestFrameSize(t *testing.T) {
	for _, size := range []int{MinFrameBytes - 1, MinFrameBytes, 256, MaxFrameBytes, MaxFrameBytes + 1} {
		frame := make([]byte, size)
		binary.BigEndian.PutUint32(frame, 0x42575431)
		frame[4] = 1
		for i := 24; i < size; i++ {
			frame[i] = byte(i)
		}
		supported := size >= MinFrameBytes && size <= MaxFrameBytes
		if Valid(frame, size) != supported || Valid(frame[:size-1], size) || Valid(frame, size-1) {
			t.Fatalf("incorrect length check at %d bytes", size)
		}
		frame[size-1] ^= 1
		if Valid(frame, size) {
			t.Fatalf("corrupted %d-byte payload accepted", size)
		}
	}
}
