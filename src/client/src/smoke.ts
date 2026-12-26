import { equal, frame, StreamReader } from "./protocol.js";

type Mode = "WS" | "WT-S" | "WT-D";
const ready = new TextEncoder().encode("READY");
const ack = new TextEncoder().encode("ACK");

/** Open a binary WebSocket connection. */
export async function openSocket(port: number) {
  const socket = new WebSocket(`wss://bench.test:${port}/ws`);
  socket.binaryType = "arraybuffer";
  /** Resolve the pending operation or reject its connection failure. */
  await new Promise<void>((resolve, reject) => {
    /** Resolve the pending operation with the received value. */
    socket.onopen = () => resolve();
    /** Resolve the pending operation or reject its connection failure. */
    socket.onerror = () => reject(new Error("WebSocket handshake rejected"));
  });
  return socket;
}

/** Open a pinned WebTransport connection. */
export async function openTransport(port: number, hash: string, datagram = false) {
  /** Decode the hexadecimal byte. */
  const value = Uint8Array.from(hash.match(/../g)!, (b) => parseInt(b, 16));
  const session = new WebTransport(
    `https://bench.test:${port}/wt${datagram ? "?mode=datagram" : ""}`,
    {
      serverCertificateHashes: [{ algorithm: "sha-256", value }],
    },
  );
  await session.ready;
  return session;
}

const handshakeTimeoutMs = 5000;

/** Exchange control bytes reliably before selecting the data channel. */
async function handshake(session: WebTransport, datagram: boolean) {
  const stream = await session.createBidirectionalStream();
  const writer = stream.writable.getWriter();
  const reader = new StreamReader(stream.readable.getReader());
  await writer.write(ready);
  equal(await reader.read(ack.length), ack);
  if (!datagram) return { writer, read: reader.read.bind(reader) };
  const packets = session.datagrams.readable.getReader();
  return {
    writer: session.datagrams.writable.getWriter(),
    /** Preserve each datagram boundary for frame validation. */
    async read() {
      const result = await packets.read();
      if (result.done) throw Error("end of datagrams");
      return result.value;
    },
  };
}

/** Bound stream creation and READY/ACK independently of the measurement. */
export async function startTransport(session: WebTransport, datagram: boolean) {
  let timer: number | undefined;
  /** Fail initialization when the control stream stalls. */
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error("WT READY/ACK timeout")), handshakeTimeoutMs);
  });
  try {
    return await Promise.race([handshake(session, datagram), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Send probe frames and validate their echoes. */
export async function probe(mode: Mode, hash: string, frameBytes: number) {
  /** Create the frame for this sequence number. */
  const frames = [0n, 1n, 2n].map((seq) => frame(0xffffffffffffffffn, 1, seq, frameBytes));
  if (mode === "WS") {
    const socket = await openSocket(8443);
    try {
      for (const request of [ready, ...frames]) {
        /** Resolve the pending operation or reject its connection failure. */
        const reply = new Promise<Uint8Array>((resolve, reject) => {
          /** Resolve the pending operation or reject its connection failure. */
          socket.onmessage = (e) =>
            e.data instanceof ArrayBuffer
              ? resolve(new Uint8Array(e.data))
              : reject(new Error("nonbinary"));
          /** Resolve the pending operation or reject its connection failure. */
          socket.onclose = () => reject(new Error("closed"));
        });
        socket.send(request);
        equal(await reply, request === ready ? ack : request);
      }
    } finally {
      socket.close();
    }
    return { mode, exactFrames: frames.length };
  }
  const datagram = mode === "WT-D";
  const session = await openTransport(8443, hash, datagram);
  try {
    const maximum = session.datagrams.maxDatagramSize;
    if (datagram && maximum < frameBytes) return { mode, supported: false, maximum };
    const { writer, read } = await startTransport(session, datagram);
    for (const request of frames) {
      await writer.write(request);
      equal(await read(request.length), request);
    }
    if (!datagram) await writer.close();
    return { mode, supported: true, exactFrames: frames.length, maximum };
  } finally {
    session.close();
  }
}

Object.assign(globalThis, { bench: { probe, openSocket, openTransport } });
