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

// ---- Rotating QR tokens ----
// Token format: TICKETID.SLOT.SIGNATURE — the signature is an HMAC only the server can create,
// so a hand-made or edited QR code is rejected, and a screenshot expires after its 30s slot.
const SLOT_SECONDS = 30;
const currentSlot = () => Math.floor(Date.now() / 1000 / SLOT_SECONDS);

function qrSignature(ticketId, slot) {
  return crypto
    .createHmac("sha256", secret("QR_SECRET"))
    .update(`${ticketId}|${slot}`)
    .digest("base64url")
    .slice(0, 22);
}

function makeQrToken(ticketId) {
  const slot = currentSlot();
  const secondsLeft = SLOT_SECONDS - (Math.floor(Date.now() / 1000) % SLOT_SECONDS);
  return { token: `${ticketId}.${slot}.${qrSignature(ticketId, slot)}`, secondsLeft, slotSeconds: SLOT_SECONDS };
}

// Returns { ticketId } or { error, ticketId? }
function verifyQrToken(raw) {
  const parts = String(raw || "").trim().split(".");
  if (parts.length !== 3) return { error: "invalid" };
  const [ticketId, slotStr, sig] = parts;
  const slot = Number(slotStr);
  if (!ticketId || !Number.isInteger(slot)) return { error: "invalid" };
  const expected = Buffer.from(qrSignature(ticketId, slot));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    return { error: "forged", ticketId };
  }
  const now = currentSlot();
  if (slot !== now && slot !== now - 1) return { error: "expired", ticketId };
  return { ticketId };
}

module.exports = { signToken, requireAuth, requireRole, makeQrToken, verifyQrToken };
