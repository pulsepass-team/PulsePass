-- PulsePass database schema (PostgreSQL). Safe to run many times.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'attendee' CHECK (role IN ('attendee', 'organiser', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id           SERIAL PRIMARY KEY,
  title        TEXT NOT NULL,
  venue        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  ticket_type  TEXT NOT NULL DEFAULT 'General',
  price        INTEGER NOT NULL CHECK (price >= 0),
  seat_limit   INTEGER NOT NULL CHECK (seat_limit > 0),
  sold         INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0),
  starts_at    TIMESTAMPTZ,
  organiser_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (sold <= seat_limit)
);

CREATE TABLE IF NOT EXISTS tickets (
  id         TEXT PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  price      INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'used', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at    TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS tickets_owner_idx ON tickets(owner_id);
CREATE INDEX IF NOT EXISTS tickets_event_idx ON tickets(event_id);

CREATE TABLE IF NOT EXISTS fraud_logs (
  id         SERIAL PRIMARY KEY,
  message    TEXT NOT NULL,
  ticket_id  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Row Level Security ON with no policies: the public Supabase Data API (anon key) cannot read or
-- change these tables (e.g. password hashes). This server connects as the table owner, which RLS
-- does not restrict, so the app keeps working. Harmless on databases other than Supabase.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE fraud_logs ENABLE ROW LEVEL SECURITY;

-- v2: organiser approval + login brute-force protection
ALTER TABLE users ADD COLUMN IF NOT EXISTS organiser_requested BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS login_attempts (
  id         SERIAL PRIMARY KEY,
  email      TEXT NOT NULL,
  ip         TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS login_attempts_email_idx ON login_attempts(email, created_at);
CREATE INDEX IF NOT EXISTS login_attempts_ip_idx ON login_attempts(ip, created_at);
ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
