package protocol

import "encoding/binary"

const (
	MinFrameBytes = 32
	MaxFrameBytes = 1200
)

// Valid checks or records frame validity.
func Valid(p []byte, frameBytes int) bool {
	if len(p) != frameBytes || frameBytes < MinFrameBytes || frameBytes > MaxFrameBytes || binary.BigEndian.Uint32(p) != 0x42575431 || p[4] != 1 || p[5] > 1 || binary.BigEndian.Uint16(p[6:]) != 0 {
		return false
	}
	seq := binary.BigEndian.Uint64(p[16:])
	for i := 24; i < len(p); i++ {
		if p[i] != byte(seq+uint64(i)) {
			return false
		}
	}
	return true
}
