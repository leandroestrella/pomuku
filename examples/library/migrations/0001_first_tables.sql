CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, language TEXT, role TEXT, owner TEXT, rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE books (id TEXT PRIMARY KEY, title TEXT, author TEXT, year INTEGER, languages TEXT, owner TEXT, borrowed INTEGER, loan_date TEXT, archived INTEGER, rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE notes (id TEXT PRIMARY KEY, book_id TEXT, text TEXT, rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE tokens (id TEXT PRIMARY KEY, name TEXT NOT NULL, secret_hash TEXT NOT NULL, scope TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, last_used_on TEXT, revoked_at TEXT);
CREATE TABLE history (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, actor_kind TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT NOT NULL, label TEXT NOT NULL, changes TEXT NOT NULL);
CREATE TABLE outbox (seq INTEGER PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT NOT NULL, op TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX sessions_by_email ON sessions (email);
