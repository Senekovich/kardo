// R2 is free up to 10 GB. The rest is left for study records.
const MAX_SHARED_BYTES = 9_500_000_000;
const MAX_PART_BYTES = 95_000_000;
const MAX_PROGRESS_BYTES = 5_000_000;
const DAY_MS = 86_400_000;

interface User {
  id: string;
  name: string;
  admin: number;
}

interface Deck {
  id: string;
  owner: string;
  name: string;
  cards: number;
  version: string;
  parts: number;
  bytes: number;
  updated: number;
}

interface Upload {
  version: string;
  deck: string;
  owner: string;
  name: string;
  cards: number;
  parts: number;
  bytes: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Version',
  'Access-Control-Expose-Headers': 'X-Version',
  'Access-Control-Max-Age': '86400',
};

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createKey(): string {
  const chars = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => KEY_ALPHABET[byte % 32]);
  return chars.join('').replace(/.{4}(?=.)/g, '$&-');
}

async function hashKey(key: string): Promise<string> {
  const plain = key.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(plain));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function authenticate(request: Request, env: Env): Promise<User> {
  const key = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  const user =
    key &&
    (await env.DB.prepare('SELECT id, name, admin FROM users WHERE key_hash = ?')
      .bind(await hashKey(key))
      .first<User>());
  if (!user) throw new HttpError(401, 'This personal key is not valid.');
  return user;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null) throw new HttpError(400, 'The request is not valid JSON.');
  return body as Record<string, unknown>;
}

function readText(value: unknown, label: string, maxLength: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > maxLength) throw new HttpError(400, `${label} must have 1 to ${maxLength} characters.`);
  return text;
}

function readCount(value: unknown, label: string, max: number): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > max) {
    throw new HttpError(400, `${label} must be between 1 and ${max}.`);
  }
  return value as number;
}

async function deletePrefix(env: Env, prefix: string): Promise<void> {
  for (;;) {
    const { objects } = await env.FILES.list({ prefix });
    if (objects.length === 0) return;
    await env.FILES.delete(objects.map((object) => object.key));
  }
}

const partKey = (deck: string, version: string, part: number) => `decks/${deck}/${version}/${part}`;
const progressKey = (user: string, deck: string) => `progress/${user}/${deck}`;

async function getSharedBytes(env: Env): Promise<number> {
  const row = await env.DB.prepare(
    'SELECT (SELECT COALESCE(SUM(bytes), 0) FROM decks) + (SELECT COALESCE(SUM(bytes), 0) FROM uploads) AS bytes'
  ).first<{ bytes: number }>();
  return row!.bytes;
}

/** Unfinished uploads count as used space until they are discarded. */
async function discardUploads(env: Env, condition: 'owner = ?' | 'created < ?', value: string | number): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT version, deck FROM uploads WHERE ${condition}`)
    .bind(value)
    .all<{ version: string; deck: string }>();
  for (const { version, deck } of results) {
    await deletePrefix(env, `decks/${deck}/${version}/`);
    await env.DB.prepare('DELETE FROM uploads WHERE version = ?').bind(version).run();
  }
}

async function getDeck(env: Env, id: string): Promise<Deck> {
  const deck = await env.DB.prepare('SELECT * FROM decks WHERE id = ?').bind(id).first<Deck>();
  if (!deck) throw new HttpError(404, 'This deck is no longer shared.');
  return deck;
}

async function join(request: Request, env: Env): Promise<Response> {
  const body = await readBody(request);
  const name = readText(body.name, 'The name', 40);
  const code = await hashKey(readText(body.code, 'The invite code', 100));
  const admin = code === (await hashKey(env.ADMIN_CODE));
  if (!admin && code !== (await hashKey(env.INVITE_CODE))) throw new HttpError(403, 'This invite code is not valid.');

  const key = createKey();
  await env.DB.prepare('INSERT INTO users (id, name, key_hash, admin, created) VALUES (?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), name, await hashKey(key), Number(admin), Date.now())
    .run();
  return json({ key, name, admin }, 201);
}

async function deleteAccount(env: Env, user: User): Promise<Response> {
  await deletePrefix(env, `progress/${user.id}/`);
  await discardUploads(env, 'owner = ?', user.id);
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
  return json({});
}

async function listDecks(env: Env, user: User): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT decks.*, users.name AS ownerName FROM decks LEFT JOIN users ON users.id = decks.owner ORDER BY decks.name`
  ).all<Deck & { ownerName: string | null }>();
  return json({
    decks: results.map(({ owner, ...deck }) => ({
      ...deck,
      mine: owner === user.id,
      canDelete: owner === user.id || user.admin === 1,
    })),
    usedBytes: await getSharedBytes(env),
    maxBytes: MAX_SHARED_BYTES,
  });
}

async function startUpload(request: Request, env: Env, user: User): Promise<Response> {
  const body = await readBody(request);
  const name = readText(body.name, 'The deck name', 200);
  const cards = readCount(body.cards, 'The number of cards', 100_000);
  const parts = readCount(body.parts, 'The number of parts', 1000);
  const bytes = readCount(body.bytes, 'The size', MAX_SHARED_BYTES);
  const deck = typeof body.deck === 'string' ? body.deck : crypto.randomUUID();
  if (body.deck && (await getDeck(env, deck)).owner !== user.id) {
    throw new HttpError(403, 'Only the person who shared this deck can update it.');
  }
  // The app uploads one deck at a time, so an earlier upload that is still open has failed.
  await discardUploads(env, 'owner = ?', user.id);
  if ((await getSharedBytes(env)) + bytes > MAX_SHARED_BYTES) {
    throw new HttpError(507, 'The server is full. Delete a shared deck first.');
  }

  const version = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO uploads (version, deck, owner, name, cards, parts, bytes, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(version, deck, user.id, name, cards, parts, bytes, Date.now())
    .run();
  return json({ deck, version }, 201);
}

async function getUpload(env: Env, user: User, version: string): Promise<Upload> {
  const upload = await env.DB.prepare('SELECT * FROM uploads WHERE version = ? AND owner = ?')
    .bind(version, user.id)
    .first<Upload>();
  if (!upload) throw new HttpError(404, 'This upload has expired. Share the deck again.');
  return upload;
}

async function putPart(request: Request, env: Env, user: User, version: string, part: number): Promise<Response> {
  const upload = await getUpload(env, user, version);
  const size = Number(request.headers.get('Content-Length'));
  if (part >= upload.parts || !request.body || !(size > 0)) throw new HttpError(400, 'This part is not valid.');
  if (size > Math.min(MAX_PART_BYTES, upload.bytes)) throw new HttpError(413, 'This part is too large.');
  await env.FILES.put(partKey(upload.deck, version, part), request.body);
  return json({});
}

async function publish(env: Env, user: User, version: string): Promise<Response> {
  const upload = await getUpload(env, user, version);
  const { objects } = await env.FILES.list({ prefix: `decks/${upload.deck}/${version}/` });
  const size = objects.reduce((sum, object) => sum + object.size, 0);
  if (objects.length !== upload.parts || size > upload.bytes) {
    throw new HttpError(409, 'The upload is incomplete. Share the deck again.');
  }

  const previous = await env.DB.prepare('SELECT version FROM decks WHERE id = ?')
    .bind(upload.deck)
    .first<{ version: string }>();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO decks (id, owner, name, cards, version, parts, bytes, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, cards = excluded.cards, version = excluded.version,
         parts = excluded.parts, bytes = excluded.bytes, updated = excluded.updated`
    ).bind(upload.deck, user.id, upload.name, upload.cards, version, upload.parts, size, Date.now()),
    env.DB.prepare('DELETE FROM uploads WHERE version = ?').bind(version),
  ]);
  if (previous) await deletePrefix(env, `decks/${upload.deck}/${previous.version}/`);
  return json({ id: upload.deck, version });
}

async function getPart(env: Env, id: string, version: string, part: number): Promise<Response> {
  const object = await env.FILES.get(partKey(id, version, part));
  if (!object) throw new HttpError(404, 'This deck has changed or is no longer shared. Refresh the list.');
  return new Response(object.body, {
    headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Content-Length': String(object.size) },
  });
}

async function deleteDeck(env: Env, user: User, id: string): Promise<Response> {
  const deck = await getDeck(env, id);
  if (deck.owner !== user.id && !user.admin) {
    throw new HttpError(403, 'Only the person who shared this deck or an admin can delete it.');
  }
  await deletePrefix(env, `decks/${id}/`);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM decks WHERE id = ?').bind(id),
    env.DB.prepare('DELETE FROM uploads WHERE deck = ?').bind(id),
  ]);
  const { results } = await env.DB.prepare('SELECT id FROM users').all<{ id: string }>();
  for (let i = 0; i < results.length; i += 1000) {
    await env.FILES.delete(results.slice(i, i + 1000).map((row) => progressKey(row.id, id)));
  }
  return json({});
}

async function getProgress(env: Env, user: User, id: string): Promise<Response> {
  const object = await env.FILES.get(progressKey(user.id, id));
  if (!object) return new Response(null, { status: 204, headers: CORS });
  return new Response(object.body, {
    headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'X-Version': object.etag },
  });
}

async function putProgress(request: Request, env: Env, user: User, id: string): Promise<Response> {
  await getDeck(env, id);
  const size = Number(request.headers.get('Content-Length'));
  if (!request.body || !(size > 0) || size > MAX_PROGRESS_BYTES) throw new HttpError(413, 'The record is too large.');
  const version = request.headers.get('X-Version');
  // Without a version the client believes nothing is stored yet, and "*" fails if something is.
  const saved = await env.FILES.put(progressKey(user.id, id), request.body, {
    onlyIf: version ? { etagMatches: version } : new Headers({ 'If-None-Match': '*' }),
  });
  if (!saved) throw new HttpError(412, 'Another device saved first.');
  return json({});
}

type Handler = (context: { request: Request; env: Env; user: User }, ...params: string[]) => Promise<Response>;

const ROUTES: [string, RegExp, Handler][] = [
  ['GET', /^\/me$/, async ({ user }) => json({ name: user.name, admin: user.admin === 1 })],
  ['DELETE', /^\/me$/, ({ env, user }) => deleteAccount(env, user)],
  ['GET', /^\/decks$/, ({ env, user }) => listDecks(env, user)],
  ['DELETE', /^\/decks\/([\w-]+)$/, ({ env, user }, id) => deleteDeck(env, user, id)],
  ['GET', /^\/decks\/([\w-]+)\/([\w-]+)\/(\d+)$/, ({ env }, id, version, part) => getPart(env, id, version, Number(part))],
  ['POST', /^\/uploads$/, ({ request, env, user }) => startUpload(request, env, user)],
  ['PUT', /^\/uploads\/([\w-]+)\/(\d+)$/, ({ request, env, user }, version, part) => putPart(request, env, user, version, Number(part))],
  ['POST', /^\/uploads\/([\w-]+)$/, ({ env, user }, version) => publish(env, user, version)],
  ['GET', /^\/progress\/([\w-]+)$/, ({ env, user }, id) => getProgress(env, user, id)],
  ['PUT', /^\/progress\/([\w-]+)$/, ({ request, env, user }, id) => putProgress(request, env, user, id)],
];

async function route(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === 'POST' && pathname === '/join') return join(request, env);

  const user = await authenticate(request, env);
  for (const [method, pattern, handler] of ROUTES) {
    const match = method === request.method && pattern.exec(pathname);
    if (match) return handler({ request, env, user }, ...match.slice(1));
  }
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      return await route(request, env);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'The server had a problem. Try again later.' }, 500);
    }
  },

  /** Clears uploads that were started but never finished, so they stop taking up space. */
  async scheduled(_controller, env) {
    await discardUploads(env, 'created < ?', Date.now() - DAY_MS);
  },
} satisfies ExportedHandler<Env>;
