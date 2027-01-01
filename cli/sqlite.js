// SQLite on this computer with the interface of a Cloudflare Durable Object, so that the same archive works in both.

import { DatabaseSync } from 'node:sqlite';

export function openStorage(path = ':memory:') {
  const db = new DatabaseSync(path);
  return { exec: (query, ...params) => db.prepare(query).all(...params) };
}
