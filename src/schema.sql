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

-- v3: offline QR key versions, ticket transfers, smart waitlist, verified reviews
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS key_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS ticket_transfers (
  id         SERIAL PRIMARY KEY,
  ticket_id  TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  from_user  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  to_user    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ticket_transfers_ticket_idx ON ticket_transfers(ticket_id);

CREATE TABLE IF NOT EXISTS waitlist (
  id         SERIAL PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'offered', 'claimed', 'expired', 'left')),
  offered_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS waitlist_event_status_idx ON waitlist(event_id, status);

CREATE TABLE IF NOT EXISTS reviews (
  id         SERIAL PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment    TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, user_id)
);

ALTER TABLE ticket_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;

-- v4: twin-city marketplace (Rawalpindi & Islamabad), categories, edit/cancel, scalable browsing
ALTER TABLE events ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT 'Islamabad'
  CHECK (city IN ('Islamabad', 'Rawalpindi'));
ALTER TABLE events ADD COLUMN IF NOT EXISTS area TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Community';
ALTER TABLE events ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'cancelled'));
ALTER TABLE events ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS events_city_start_idx ON events(city, starts_at);
CREATE INDEX IF NOT EXISTS events_status_start_idx ON events(status, starts_at);
CREATE INDEX IF NOT EXISTS events_category_idx ON events(category);
CREATE INDEX IF NOT EXISTS events_organiser_idx ON events(organiser_id);
CREATE INDEX IF NOT EXISTS waitlist_user_idx ON waitlist(user_id);
CREATE INDEX IF NOT EXISTS reviews_event_idx ON reviews(event_id);

-- Give the two original demo events a real home (runs once: only while their area is empty).
UPDATE events SET city = 'Islamabad', area = 'Lake View Park', category = 'Music', venue = 'Lake View Park Amphitheatre'
  WHERE title = 'Cyberpunk Music Fest' AND area = '';
UPDATE events SET city = 'Rawalpindi', area = 'Saddar', category = 'Tech', venue = 'NUST Seminar Hall'
  WHERE title = 'AI & Web Hackathon' AND area = '';

-- ---------- v5: promo codes, notifications, announcer updates, featured events, cover images ----------
ALTER TABLE events ADD COLUMN IF NOT EXISTS featured BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE events ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS promo_code TEXT;
CREATE INDEX IF NOT EXISTS events_featured_idx ON events(featured) WHERE featured;
CREATE INDEX IF NOT EXISTS tickets_event_status_idx ON tickets(event_id, status);
CREATE INDEX IF NOT EXISTS fraud_logs_created_idx ON fraud_logs(created_at);

CREATE TABLE IF NOT EXISTS promo_codes (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  percent_off INTEGER NOT NULL CHECK (percent_off BETWEEN 1 AND 100),
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
  used INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, code)
);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS event_updates (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS event_updates_event_idx ON event_updates(event_id, created_at DESC);

ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_updates ENABLE ROW LEVEL SECURITY;

-- ---------- v6: universities, map locations, messaging ----------
CREATE TABLE IF NOT EXISTS universities (
  id SERIAL PRIMARY KEY,
  short TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS university_id INTEGER REFERENCES universities(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS university_id INTEGER REFERENCES universities(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE events ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
CREATE INDEX IF NOT EXISTS events_university_idx ON events(university_id);
CREATE INDEX IF NOT EXISTS users_university_idx ON users(university_id);

-- A conversation is between the person who started it and either one user (e.g. the announcer of
-- an event) or a university (all of its verified representatives can answer).
CREATE TABLE IF NOT EXISTS conversations (
  id SERIAL PRIMARY KEY,
  event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
  starter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  university_id INTEGER REFERENCES universities(id) ON DELETE CASCADE,
  subject TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  starter_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recipient_read_at TIMESTAMPTZ NOT NULL DEFAULT 'epoch',
  CHECK (recipient_id IS NOT NULL OR university_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS conversations_starter_idx ON conversations(starter_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS conversations_recipient_idx ON conversations(recipient_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS conversations_university_idx ON conversations(university_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(conversation_id, id);

ALTER TABLE universities ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
