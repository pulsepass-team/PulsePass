const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const isProd = process.env.NODE_ENV === "production" || !!process.env.VERCEL;

function secret(name) {
  const value = process.env[name];
  if (value) return value;
  if (isProd) throw new Error(`${name} must be set in production (see .env.example).`);
  return `dev-only-${name}-change-me`;
}

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role, name: user.name }, secret("JWT_SECRET"), { expiresIn: "7d" });
}

// Express middleware: attaches req.user or responds 401.
// The role is read from the database (not the token), so when an admin promotes or demotes
// someone it takes effect on their very next request.
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Please log in first." });
  let payload;
  try {
    payload = jwt.verify(token, secret("JWT_SECRET"));
  } catch {
    return res.status(401).json({ error: "Session expired. Please log in again." });
  }
  try {
    const { rows } = await require("./db").query("SELECT id, name, role FROM users WHERE id = $1", [payload.sub]);
    if (!rows[0]) return res.status(401).json({ error: "Account no longer exists." });
    req.user = rows[0];
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "You do not have permission for this action." });
    }
    next();
  };
}

// ---- Rotating QR tokens (work offline, like a 2-factor code) ----
// Each ticket has its own key: HMAC(QR_SECRET, ticket id + key version). The owner's phone gets that
// key once and then makes a new code every 30 s by itself, even without internet:
//     TICKETID.SLOT.SIGNATURE   where SIGNATURE = HMAC(ticket key, "TICKETID|SLOT")
// Only the server knows QR_SECRET, so codes can't be forged; a screenshot expires after its slot;
// and transferring a ticket bumps the key version, so the previous owner's codes stop working.
const SLOT_SECONDS = 30;
const currentSlot = () => Math.floor(Date.now() / 1000 / SLOT_SECONDS);

function ticketKey(ticketId, version = 0) {
  return crypto.createHmac("sha256", secret("QR_SECRET")).update(`ticket-key|${ticketId}|${version}`).digest();
}

function qrSignature(ticketId, slot, version = 0) {
  return crypto.createHmac("sha256", ticketKey(ticketId, version)).update(`${ticketId}|${slot}`).digest("base64url").slice(0, 22);
}

// What the owner's phone needs to make codes offline.
function qrKeyFor(ticketId, version = 0) {
  const nowSec = Math.floor(Date.now() / 1000);
  const slot = currentSlot();
  return {
    key: ticketKey(ticketId, version).toString("base64url"),
    serverTime: Date.now(),
    slotSeconds: SLOT_SECONDS,
    // also a ready-made code, for browsers without Web Crypto
    token: `${ticketId}.${slot}.${qrSignature(ticketId, slot, version)}`,
    secondsLeft: SLOT_SECONDS - (nowSec % SLOT_SECONDS),
  };
}

// Splits a scanned code; returns null when it isn't in the PulsePass format.
function parseQrToken(raw) {
  const parts = String(raw || "").trim().split(".");
  if (parts.length !== 3) return null;
  const [ticketId, slotStr, sig] = parts;
  const slot = Number(slotStr);
  if (!/^TKT-[A-Z0-9]{4,12}$/.test(ticketId) || !Number.isInteger(slot) || !sig) return null;
  return { ticketId, slot, sig };
}

// Checks a parsed code against the ticket's current key version. Returns "ok" | "forged" | "expired".
// One slot of clock difference either way is allowed (phones' clocks are rarely exact).
function checkQrToken(parsed, version = 0) {
  const expected = Buffer.from(qrSignature(parsed.ticketId, parsed.slot, version));
  const given = Buffer.from(parsed.sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return "forged";
  const now = currentSlot();
  if (Math.abs(parsed.slot - now) > 1) return "expired";
  return "ok";
}

module.exports = { signToken, requireAuth, requireRole, qrKeyFor, parseQrToken, checkQrToken, qrSignature, currentSlot };
