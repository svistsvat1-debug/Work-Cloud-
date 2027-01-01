// Opens the raw WebSocket. Node and Cloudflare do it differently, everything above this file is shared.

/** The server behind the public demo terminal: https://pocketoption.com/en/cabinet/try-demo/ */
const HOST = 'try-demo-eu.po.market';
const PATH = '/socket.io/?EIO=4&transport=websocket';

/** Without this header the server closes the connection right after the sign-in. */
const ORIGIN = 'https://pocketoption.com';

export async function openNodeSocket() {
  const socket = new WebSocket(`wss://${HOST}${PATH}`, { headers: { Origin: ORIGIN } });
  socket.binaryType = 'arraybuffer';
  return socket;
}

export async function openWorkerSocket() {
  const attempt = new AbortController();
  const timer = setTimeout(() => attempt.abort(), 10_000);
  try {
    const response = await fetch(`https://${HOST}${PATH}`, { headers: { Upgrade: 'websocket', Origin: ORIGIN }, signal: attempt.signal });
    if (!response.webSocket) throw new Error(`сервер котировок не відкрив з'єднання, код ${response.status}`);
    response.webSocket.binaryType = 'arraybuffer';
    return response.webSocket;
  } finally {
    clearTimeout(timer);
  }
}
