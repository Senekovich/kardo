CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  admin INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);

CREATE TABLE decks (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  cards INTEGER NOT NULL,
  version TEXT NOT NULL,
  parts INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  updated INTEGER NOT NULL
);

-- A version that is still being uploaded. It becomes visible in decks once every part has arrived.
CREATE TABLE uploads (
  version TEXT PRIMARY KEY,
  deck TEXT NOT NULL,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  cards INTEGER NOT NULL,
  parts INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created INTEGER NOT NULL
);
