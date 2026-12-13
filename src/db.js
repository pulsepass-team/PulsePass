// Database layer.
// - If DATABASE_URL is set, connects to real PostgreSQL (Neon, Supabase, Railway, your own VPS...).
// - Otherwise uses PGlite: an embedded Postgres that needs no install, so `npm start` just works locally.
const fs = require("fs");
const path = require("path");

const SCHEMA = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

let backend = null; // { query(text, params) -> {rows}, tx(fn) }
let readyPromise = null;

async function createBackend() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require("pg");
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DB_POOL_MAX || 5),
    });
    return {
      kind: "postgres",
      query: (text, params) => pool.query(text, params),
      exec: (sql) => pool.query(sql),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await fn({ query: (t, p) => client.query(t, p) });
          await client.query("COMMIT");
          return result;
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      },
    };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = process.env.PGLITE_DIR || (process.env.VERCEL ? undefined : path.join(process.cwd(), ".data"));
  if (process.env.VERCEL) {
    console.warn("[db] No DATABASE_URL on Vercel: using an in-memory database. Data will NOT persist. Add a Postgres database!");
  }
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  // PGlite runs one query at a time, so a simple promise queue gives us safe transactions.
  let chain = Promise.resolve();
  const serialize = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };
  return {
    kind: "pglite",
    query: (text, params) => serialize(() => db.query(text, params)),
    exec: (sql) => serialize(() => db.exec(sql)),
    tx: (fn) => serialize(() => db.transaction((t) => fn({ query: (q, p) => t.query(q, p) }))),
  };
}

async function seed(db) {
  const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM users");
  if (rows[0].n > 0) return;

  const bcrypt = require("bcryptjs");
  const adminEmail = (process.env.ADMIN_EMAIL || "admin@pulsepass.local").toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || "admin12345";
  const hash = await bcrypt.hash(adminPassword, 10);
  const admin = await db.query(
    "INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin') RETURNING id",
    ["Platform Admin", adminEmail, hash]
  );
  const adminId = admin.rows[0].id;

  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  await db.query(
    `INSERT INTO events (title, venue, description, ticket_type, price, seat_limit, starts_at, organiser_id) VALUES
     ($1, $2, $3, 'VIP', 1500, 30, $4, $9),
     ($5, $6, $7, 'General', 800, 50, $8, $9)`,
    [
      "Cyberpunk Music Fest",
      "Main Auditorium",
      "Synthwave headliners, neon light show and a VIP lounge.",
      new Date(now + 14 * day).toISOString(),
      "AI & Web Hackathon",
      "Seminar Hall",
      "24-hour build sprint with mentors, prizes and free food.",
      new Date(now + 21 * day).toISOString(),
      adminId,
    ]
  );
  await db.query("INSERT INTO fraud_logs (message) VALUES ($1)", [
    "System initialized. Monitoring duplicate and expired QR scans.",
  ]);
  console.log(`[db] Seeded admin account ${adminEmail} and 2 demo events.`);
}

function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      backend = await createBackend();
      await backend.exec(SCHEMA);
      await seed(backend);
      console.log(`[db] Ready (${backend.kind}).`);
      return backend;
    })().catch((err) => {
      readyPromise = null; // allow retry on next request
      throw err;
    });
  }
  return readyPromise;
}

module.exports = {
  ready,
  query: async (text, params) => (await ready()).query(text, params),
  tx: async (fn) => (await ready()).tx(fn),
};
