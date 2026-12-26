package transports

import (
	"bench/echo"
	"github.com/quic-go/quic-go/http3"
	wt "github.com/quic-go/webtransport-go"
	"io"
	"log"
	"net/http"
)

// StreamEcho handles READY/ACK and reads data frames only in stream mode.
func StreamEcho(s io.ReadWriter, datagram bool, frameBytes int) error {
	size := len("READY")
	for ready := false; ; ready = true {
		p := make([]byte, size)
		if _, err := io.ReadFull(s, p); err != nil {
			return err
		}
		counts := echo.Receive(p, ready)
		reply, err := echo.Reply(p, ready, frameBytes)
		counts.Valid(err == nil)
		if err != nil {
			return err
		}
		for len(reply) > 0 {
			n, err := s.Write(reply)
			if err != nil {
				counts.Written(false)
				return err
			}
			if n == 0 {
				counts.Written(false)
				return io.ErrShortWrite
			}
			reply = reply[n:]
		}
		counts.Written(true)
		if datagram {
			return nil
		}
		size = frameBytes
	}
}

// WebTransport returns the WebTransport request handler.
func WebTransport(server *wt.Server, frameBytes int) http.HandlerFunc {
	// Handle the incoming WebTransport request.
	return func(w http.ResponseWriter, r *http.Request) {
		session, err := server.Upgrade(w, r)
		if err != nil {
			log.Printf("WT upgrade: %v", err)
			return
		}
		echo.Active.Add(1)
		defer echo.Active.Add(-1)
		defer session.CloseWithError(0, "finished")
		state := session.ConnectionState()
		log.Printf("peer HTTP/3 SETTINGS=%+v server additional SETTINGS=%v", w.(http3.Hijacker).Connection().Settings(), server.H3.AdditionalSettings)
		log.Printf("WT request=%s http=%s alpn=%s quic=%s datagrams=%t draft-response=%s", r.Method, r.Proto, state.TLS.NegotiatedProtocol, state.Version, state.SupportsDatagrams, w.Header().Get("Sec-Webtransport-Http3-Draft"))
		s, err := session.AcceptStream(session.Context())
		if err != nil {
			return
		}
		// Close the session if an extra stream is accepted.
		go func() {
			if _, err := session.AcceptStream(session.Context()); err == nil {
				session.CloseWithError(1, "extra stream")
			}
		}()
		datagram := r.URL.Query().Get("mode") == "datagram"
		if err := StreamEcho(s, datagram, frameBytes); err != nil {
			if err != io.EOF {
				log.Printf("WT stream: %v", err)
			}
			return
		}
		log.Print("WT-D ACK written")
		for {
			p, err := session.ReceiveDatagram(session.Context())
			if err != nil {
				return
			}
			counts := echo.Receive(p, true)
			reply, err := echo.Reply(p, true, frameBytes)
			counts.Valid(err == nil)
			if err != nil {
				return
			}
			err = session.SendDatagram(reply)
			counts.Written(err == nil)
			if err != nil {
				return
			}
		}
	}
}
