// Framing used between the Pocket Option terminal and its quote server: Engine.IO 4 + Socket.IO 5.
// Pure functions and a small decoder, no network code. Protocol reference: docs/QUOTES.md.

const utf8 = new TextDecoder();

function json(text) {
  try { return JSON.parse(text); } catch { return text; }
}

/** Encodes a client event, e.g. encodeEvent('changeSymbol', { asset, period }). */
export function encodeEvent(name, data) {
  return '42' + JSON.stringify(data === undefined ? [name] : [name, data]);
}

/**
 * Turns raw WebSocket messages into packets. Market data arrives as a text header followed by binary
 * attachments, so the decoder keeps the header until all its attachments are here.
 */
export class PacketDecoder {
  #header = null;
  #attachments = [];

  /** @param {string|ArrayBuffer|Uint8Array} frame @returns {{type: string, [key: string]: any} | null} null = more frames needed */
  decode(frame) {
    if (typeof frame !== 'string') return this.#attachment(frame);
    const body = frame.slice(1);
    switch (frame[0]) {
      case '0': return { type: 'open', data: json(body) };
      case '1': return { type: 'close' };
      case '2': return { type: 'ping' };
      case '3': return { type: 'pong' };
      case '4': return this.#message(body);
      default: return { type: 'unknown', raw: frame };
    }
  }

  #message(text) {
    const body = text.slice(1);
    switch (text[0]) {
      case '0': return { type: 'connected', data: json(body) };
      case '1': return { type: 'disconnected' };
      case '2': return event(json(body.slice(body.indexOf('['))));
      case '4': return { type: 'refused', data: json(body) };
      case '5': {
        const args = json(body.slice(body.indexOf('[')));
        const expected = parseInt(body, 10);
        if (!expected) return event(args);
        this.#header = { args, expected };
        this.#attachments = [];
        return null;
      }
      default: return { type: 'unknown', raw: '4' + text };
    }
  }

  #attachment(bytes) {
    if (!this.#header) return { type: 'unknown', raw: bytes };
    this.#attachments.push(json(utf8.decode(bytes)));
    const { args, expected } = this.#header;
    if (this.#attachments.length < expected) return null;
    this.#header = null;
    return event(args.map(arg => (arg?._placeholder ? this.#attachments[arg.num] : arg)));
  }
}

function event(args) {
  return Array.isArray(args) ? { type: 'event', name: args[0], data: args[1] } : { type: 'unknown', raw: args };
}
