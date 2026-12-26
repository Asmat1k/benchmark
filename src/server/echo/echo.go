package echo

import (
	"bench/protocol"
	"errors"
)

// Reply builds an echo reply for the supplied frame.
func Reply(p []byte, ready bool, frameBytes int) ([]byte, error) {
	if !ready {
		if string(p) != "READY" {
			return nil, errors.New("expected READY")
		}
		return []byte("ACK"), nil
	}
	if !protocol.Valid(p, frameBytes) {
		return nil, errors.New("invalid frame")
	}
	return p, nil
}
