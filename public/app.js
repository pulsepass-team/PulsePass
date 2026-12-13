// PulsePass — events in Islamabad & Rawalpindi. Single-page app over the /api backend.
const $ = (id) => document.getElementById(id);

const CATEGORIES = ["Music", "Tech", "Business", "Food", "Sports", "Arts", "Education", "Community"];
const AREAS = {
  Islamabad: ["F-6", "F-7", "F-8", "F-10", "G-9", "G-11", "E-7", "Blue Area", "I-8", "DHA Phase 2", "Bahria Enclave", "Margalla Hills", "Lake View Park", "H-12"],
  Rawalpindi: ["Saddar", "Raja Bazaar", "Satellite Town", "Bahria Town", "DHA Phase 1", "Chaklala", "Westridge", "Peshawar Road", "Murree Road", "Commercial Market"],
};
const CAT_ICONS = {
  Music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  Tech: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  Business: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
  Food: '<path d="M4 3v8a3 3 0 0 0 6 0V3M7 3v18M17 21V3c-2 0-4 3-4 7s2 4 4 4"/>',
  Sports: '<circle cx="12" cy="12" r="9"/><path d="M12 3a15 15 0 0 0 0 18M3 12h18"/>',
  Arts: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-2 0-3 2 0 3 0a4 4 0 0 0 4-4c0-5-4-9-9-9z"/><circle cx="7.5" cy="11" r="1"/><circle cx="11" cy="7" r="1"/><circle cx="16" cy="8" r="1"/>',
  Education: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  Community: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20a6 6 0 0 1 12 0M15 20a4.5 4.5 0 0 1 7-3.7"/>',
};
const ICON = {
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
  pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  cal: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
};
const svg = (paths, cls = "ico") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;

const state = {
  token: localStorage.getItem("pp_token"),
  user: null,
  city: localStorage.getItem("pp_city") || "",
  saved: new Set(JSON.parse(localStorage.getItem("pp_saved") || "[]")),
  filters: { q: "", category: "", when: "", price: "", sort: "soon", savedOnly: false },
  exploreView: "list",
  pos: null,
  formPin: null,
  formPinManual: false,
  events: [],
  page: 1,
  hasMore: false,
  total: 0,
  meta: null,
  serverOffset: 0,
  tickets: [],
  selectedTicket: null,
  waitlist: [],
  qrKey: null,
  qrSlot: null,
  qrExpiresAt: 0,
  qrSlotSeconds: 30,
  liveQrToken: "",
  route: { name: "", params: [] },
  scanner: null,
  hostEvents: [],
  editing: null,
  formCity: "Islamabad",
  afterLogin: null,
};
try {
  state.user = JSON.parse(localStorage.getItem("pp_user") || "null");
} catch {}
if (!state.token) state.user = null;
let notifs = [];

// ---------- helpers ----------
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pkr = (n) => `PKR ${Number(n || 0).toLocaleString("en-PK")}`;
const priceLabel = (p) => (Number(p) === 0 ? "Free" : pkr(p));
const TZ = "Asia/Karachi";
const fmt = (iso, opts) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: TZ, ...opts }) : "");
const fmtDate = (iso) => (iso ? fmt(iso, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) : "Date to be announced");
const fmtLongDate = (iso) => fmt(iso, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtTime = (iso) => fmt(iso, { hour: "numeric", minute: "2-digit", hour12: true });
const dayNum = (iso) => fmt(iso, { day: "numeric" });
const monShort = (iso) => fmt(iso, { month: "short" });
const now = () => Date.now() + state.serverOffset;
const stars = (r) => "★★★★★".slice(0, Math.round(r)) + "☆☆☆☆☆".slice(0, 5 - Math.round(r));
const initials = (name) =>
  String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
const catOf = (c) => (CATEGORIES.includes(c) ? c : "Community");

function relTime(iso) {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - now();
  if (ms < 0) return ms > -6 * 3600e3 ? "Happening now" : "Ended";
  const h = ms / 3600e3;
  if (h < 1) return `Starts in ${Math.max(1, Math.round(ms / 60000))} min`;
  if (h < 24) return `Starts in ${Math.round(h)} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "Tomorrow" : `In ${d} days`;
}

function toast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = message;
  const host = $("toastHost");
  while (host.children.length >= 3) host.firstChild.remove();
  host.appendChild(el);
  setTimeout(() => el.classList.add("leaving"), 3400);
  setTimeout(() => el.remove(), 3800);
}

async function api(path, { method = "GET", body, raw = false } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) {
    logout(true);
    throw new Error("Your session ended — please sign in again.");
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  if (data.serverTime) state.serverOffset = data.serverTime - Date.now();
  return data;
}

async function busy(button, fn) {
  if (!button || button.disabled) return;
  button.disabled = true;
  button.classList.add("loading");
  try {
    return await fn();
  } catch (err) {
    toast(err.message, "error");
  } finally {
    button.disabled = false;
    button.classList.remove("loading");
  }
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const isHost = () => !!state.user && (state.user.role === "organiser" || state.user.role === "admin");
const isAdmin = () => state.user?.role === "admin";
const saveSaved = () => localStorage.setItem("pp_saved", JSON.stringify([...state.saved]));

// ---------- theme ----------
function renderThemeBtn() {
  const dark = document.documentElement.dataset.theme === "dark";
  $("themeBtn").innerHTML = svg(dark ? ICON.sun : ICON.moon);
}
$("themeBtn").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("pp_theme", next);
  renderThemeBtn();
  Object.values(maps).forEach((m) => m.tiles.setUrl(tileUrl()));
});
renderThemeBtn();

// ---------- password boxes: show/hide + Caps Lock hint ----------
document.querySelectorAll('input[type="password"]').forEach((input) => {
  input.setAttribute("autocapitalize", "none");
  input.setAttribute("autocorrect", "off");
  input.spellcheck = false;
  const wrap = document.createElement("div");
  wrap.className = "pw-wrap";
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const eye = document.createElement("button");
  eye.type = "button";
  eye.className = "pw-toggle";
  eye.textContent = "Show";
  eye.setAttribute("aria-label", "Show password");
  eye.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    eye.textContent = show ? "Hide" : "Show";
    eye.setAttribute("aria-label", show ? "Hide password" : "Show password");
    input.focus();
  });
  wrap.appendChild(eye);
  const caps = document.createElement("p");
  caps.className = "caps-warning hidden";
  caps.textContent = "Caps Lock is on — passwords are case-sensitive.";
  wrap.after(caps);
  const check = (e) => e.getModifierState && caps.classList.toggle("hidden", !e.getModifierState("CapsLock"));
  input.addEventListener("keydown", check);
  input.addEventListener("keyup", check);
  input.addEventListener("blur", () => caps.classList.add("hidden"));
});

// ---------- auth ----------
let authMode = "login";
function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll("#authDialog [data-tab]").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === mode);
    t.setAttribute("aria-selected", t.dataset.tab === mode);
  });
  $("nameField").classList.toggle("hidden", mode !== "register");
  $("roleField").classList.toggle("hidden", mode !== "register");
  $("authHeading").textContent = mode === "register" ? "Create your account" : "Welcome back";
  $("authSubmit").textContent = mode === "register" ? "Create account" : "Sign in";
  $("authPassword").autocomplete = mode === "register" ? "new-password" : "current-password";
}
document.querySelectorAll("#authDialog [data-tab]").forEach((t) => t.addEventListener("click", () => setAuthMode(t.dataset.tab)));

function openAuth({ reason = "", mode = "login", then = null } = {}) {
  state.afterLogin = then;
  setAuthMode(mode);
  $("authReason").textContent = reason;
  $("authReason").classList.toggle("hidden", !reason);
  if (!$("authDialog").open) $("authDialog").showModal();
  setTimeout(() => (mode === "register" ? $("authName") : $("authEmail")).focus(), 30);
}
$("signInBtn").addEventListener("click", () => openAuth());

$("authForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("authSubmit"), async () => {
    const email = $("authEmail").value.trim().toLowerCase();
    const password = $("authPassword").value;
    if (!email || !password) throw new Error("Enter your email and password.");
    const body = { email, password };
    if (authMode === "register") {
      body.name = $("authName").value.trim();
      body.role = document.querySelector('input[name="authRole"]:checked')?.value || "attendee";
      if (!body.name) throw new Error("Please enter your name.");
    }
    const data = await api(`/auth/${authMode}`, { method: "POST", body });
    setSession(data);
    $("authPassword").value = "";
    $("authPassword").type = "password";
    $("authDialog").close();
    const first = data.user.name.split(" ")[0];
    toast(
      authMode === "register"
        ? data.user.organiserRequested
          ? "Account created. Your announcer request was sent to the admin."
          : `Welcome to PulsePass, ${first}!`
        : `Welcome back, ${first}.`,
      "success"
    );
    const then = state.afterLogin;
    state.afterLogin = null;
    loadWaitlist();
    loadNotifications();
    if (then) await then();
    else render(true);
  });
});
$("authDialog").addEventListener("close", () => {
  // Closed without signing in while on a members-only page: go back to Explore.
  if (!state.user && NEEDS_LOGIN[state.route.name]) location.hash = "#/";
  state.afterLogin = state.user ? state.afterLogin : null;
});

function setSession({ token, user }) {
  if (token) {
    state.token = token;
    localStorage.setItem("pp_token", token);
  }
  state.user = user;
  localStorage.setItem("pp_user", JSON.stringify(user));
  renderHeader();
}

function logout(expired = false) {
  state.token = null;
  state.user = null;
  state.tickets = [];
  state.waitlist = [];
  state.qrKey = null;
  localStorage.removeItem("pp_token");
  localStorage.removeItem("pp_user");
  stopCamera();
  renderHeader();
  renderOfferBanner();
  if (!expired) {
    toast("You're signed out.");
    location.hash = "#/";
  }
}
$("logoutBtn").addEventListener("click", () => logout());

function renderHeader() {
  const u = state.user;
  $("signInBtn").classList.toggle("hidden", !!u);
  $("accountBtn").classList.toggle("hidden", !u);
  $("accountBtn").textContent = u ? initials(u.name) : "";
  $("accountBtn").title = u ? `${u.name} — account` : "";
  $("adminLink").classList.toggle("hidden", !isAdmin());
  $("notifBtn").classList.toggle("hidden", !u);
  if (!u) {
    notifs = [];
    $("notifPanel").classList.add("hidden");
    $("notifCount").classList.add("hidden");
    document.querySelectorAll(".msg-badge").forEach((b) => b.classList.add("hidden"));
  }
  $("citySelect").value = state.city;
  document.querySelectorAll("#citySegment [data-city]").forEach((b) => {
    const on = b.dataset.city === state.city;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
  });
}

document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
document.querySelectorAll("dialog").forEach((d) =>
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  })
);

// ---------- router ----------
const VIEWS = ["explore", "event", "organiser", "campus", "messages", "tickets", "host", "admin", "account"];
const NEEDS_LOGIN = { messages: "Sign in to see your messages.", tickets: "Sign in to see your tickets.", host: "Sign in to announce an event.", admin: "Admins only — please sign in.", account: "Sign in to manage your account." };

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const name = parts[0] || "explore";
  return { name: VIEWS.includes(name) ? name : "explore", params: parts.slice(1) };
}

function render(force = false) {
  const r = parseRoute();
  const prev = state.route;
  const same = prev.name === r.name && prev.params.join("/") === r.params.join("/");
  state.route = r;
  if (r.name !== "host" || r.params[0] !== "scan") stopCamera();
  if (r.name !== "event") stopLiveLocation();
  if (NEEDS_LOGIN[r.name] && !state.user) {
    VIEWS.forEach((v) => $(`view-${v}`).classList.toggle("hidden", v !== "explore"));
    if (!state.events.length) loadEvents();
    if (!state.meta) loadMeta();
    openAuth({ reason: NEEDS_LOGIN[r.name], then: async () => render(true) });
    return;
  }
  if (r.name === "admin" && !isAdmin()) {
    location.hash = "#/";
    return;
  }
  VIEWS.forEach((v) => $(`view-${v}`).classList.toggle("hidden", v !== r.name));
  const navKey = r.name === "event" || r.name === "organiser" ? "explore" : r.name;
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === navKey));
  if (!same) window.scrollTo({ top: 0 });

  if (r.name === "explore") {
    document.title = "PulsePass — Events in Islamabad & Rawalpindi";
    if (!state.events.length || state.staleEvents || force) loadEvents();
    if (!state.meta) loadMeta();
  }
  if (r.name === "event") showEvent(Number(r.params[0]));
  if (r.name === "organiser") showOrganiser(Number(r.params[0]));
  if (r.name === "campus") showCampus(Number(r.params[0]) || null);
  if (r.name === "messages") showMessages(Number(r.params[0]) || null);
  if (r.name === "tickets") {
    document.title = "My tickets · PulsePass";
    loadTickets(r.params[0]);
    loadWaitlist();
  }
  if (r.name === "host") renderHost(r.params);
  if (r.name === "admin") {
    document.title = "Admin · PulsePass";
    loadAdmin();
    loadUsers();
  }
  if (r.name === "account") renderAccount();
}
window.addEventListener("hashchange", () => render());

// ---------- explore ----------
const safeImg = (u) => (typeof u === "string" && /^https:\/\/[^\s"'()<>\\]+$/.test(u) ? u : "");
function coverHtml(ev, cls = "") {
  const cat = catOf(ev.category);
  const img = safeImg(ev.imageUrl);
  const badge = ev.startsAt ? `<div class="date-badge"><span>${escapeHtml(monShort(ev.startsAt))}</span><b>${escapeHtml(dayNum(ev.startsAt))}</b></div>` : "";
  return `<div class="cover ${cls} cat-${cat} ${img ? "has-img" : ""}">${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}${badge}${svg(CAT_ICONS[cat], "ico cover-ico")}${ev.featured && !cls ? '<span class="featured-tag">Featured</span>' : ""}</div>`;
}
// A broken cover image falls back to the category cover.
document.addEventListener(
  "error",
  (e) => {
    if (e.target.tagName === "IMG" && e.target.parentElement?.classList.contains("cover")) {
      e.target.parentElement.classList.remove("has-img");
      e.target.remove();
    }
  },
  true
);

function seatInfo(ev) {
  const left = ev.seatsLeft ?? Math.max(0, ev.limit - ev.sold);
  const pct = Math.min(100, Math.round(((ev.limit - left) / ev.limit) * 100));
  const cls = left === 0 ? "full" : left <= Math.max(5, ev.limit * 0.15) ? "low" : "";
  let text = `${left} of ${ev.limit} seats left`;
  if (left === 0) text = ev.waiting ? `Sold out · ${ev.waiting} waiting` : "Sold out · waitlist open";
  else if (cls === "low") text = `Only ${left} left`;
  return { left, pct, cls, text };
}

function eventCard(ev) {
  const cat = catOf(ev.category);
  const s = seatInfo(ev);
  const saved = state.saved.has(ev.id);
  return `<a class="event-card cat-${cat}" href="#/event/${ev.id}">
    ${coverHtml(ev)}
    <button class="save-btn ${saved ? "on" : ""}" type="button" data-save="${ev.id}" aria-pressed="${saved}" aria-label="${saved ? "Remove from saved" : "Save event"}">${svg(ICON.heart)}</button>
    <div class="card-body">
      <div class="card-meta">${escapeHtml(cat)} · ${escapeHtml(ev.universityShort ? `${ev.universityShort} campus` : ev.city || "")}</div>
      <h3 class="card-title">${escapeHtml(ev.title)}</h3>
      <div class="card-where">${svg(ICON.cal)}${escapeHtml(fmtDate(ev.startsAt))}</div>
      <div class="card-where">${svg(ICON.pin)}<span>${escapeHtml([ev.area, ev.venue].filter(Boolean).join(" · "))}${awayText(ev) ? ` · <span class="away">${awayText(ev)}</span>` : ""}</span></div>
      <div class="card-foot">
        <span class="price ${Number(ev.price) === 0 ? "free" : ""}">${escapeHtml(priceLabel(ev.price))}</span>
        <span class="small ${s.cls ? "urgency" : "muted"}">${ev.rating ? `<span class="stars">★</span> ${ev.rating} · ` : ""}${escapeHtml(s.text)}</span>
      </div>
      <div class="seat-bar ${s.cls}"><span style="width:${s.pct}%"></span></div>
    </div>
  </a>`;
}

function buildQuery(page) {
  const f = state.filters;
  const p = new URLSearchParams({ page, limit: state.exploreView === "map" ? 48 : 12, sort: f.sort });
  if (f.sort === "near" && state.pos) {
    p.set("lat", state.pos.lat.toFixed(4));
    p.set("lng", state.pos.lng.toFixed(4));
  }
  if (f.q) p.set("q", f.q);
  if (state.city) p.set("city", state.city);
  if (f.category) p.set("category", f.category);
  if (f.when) p.set("when", f.when);
  if (f.price) p.set("price", f.price);
  if (f.savedOnly) p.set("ids", [...state.saved].join(",") || "0");
  return p.toString();
}

let loadSeq = 0;
async function loadEvents({ append = false } = {}) {
  const seq = ++loadSeq;
  const page = append ? state.page + 1 : 1;
  if (!append) loadFeatured();
  if (!append && !state.events.length) $("eventGrid").innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton"></div>').join("");
  try {
    const data = await api(`/events?${buildQuery(page)}`);
    if (seq !== loadSeq) return;
    state.events = append ? state.events.concat(data.events) : data.events;
    state.page = data.page;
    state.hasMore = data.hasMore;
    state.total = data.total;
    state.staleEvents = false;
    state.offlineEvents = false;
    const f = state.filters;
    if (page === 1 && !f.q && !f.savedOnly && !f.category && !f.when && !f.price) {
      try {
        localStorage.setItem("pp_events", JSON.stringify(data.events));
      } catch {}
    }
  } catch (err) {
    if (seq !== loadSeq) return;
    if (!navigator.onLine || /fetch|network/i.test(err.message)) {
      const cached = JSON.parse(localStorage.getItem("pp_events") || "[]");
      state.events = cached;
      state.hasMore = false;
      state.total = cached.length;
      state.offlineEvents = true;
    } else {
      $("eventGrid").innerHTML = `<div class="card empty-state" style="grid-column:1/-1"><h3>Couldn't load events</h3><p>${escapeHtml(err.message)}</p></div>`;
      return;
    }
  }
  renderEvents();
}

async function loadFeatured() {
  const f = state.filters;
  const box = $("featuredBox");
  if (f.q || f.category || f.when || f.price || f.savedOnly || !navigator.onLine) return box.classList.add("hidden");
  try {
    const p = new URLSearchParams({ featured: 1, limit: 4 });
    if (state.city) p.set("city", state.city);
    const { events } = await api(`/events?${p}`);
    box.classList.toggle("hidden", !events.length);
    $("featuredGrid").innerHTML = events.map(eventCard).join("");
  } catch {
    box.classList.add("hidden");
  }
}

function renderEvents() {
  const f = state.filters;
  const where = state.city || "Islamabad & Rawalpindi";
  $("resultCount").textContent = state.offlineEvents
    ? "You're offline — showing events saved on this device."
    : `${state.total} event${state.total === 1 ? "" : "s"} in ${where}`;
  if (!state.events.length) {
    const hasFilters = f.q || f.category || f.when || f.price || f.savedOnly;
    $("eventGrid").innerHTML = `<div class="card empty-state" style="grid-column:1/-1">
      <h3>${f.savedOnly ? "No saved events yet" : "No events match"}</h3>
      <p>${f.savedOnly ? "Tap the heart on any event to keep it here." : hasFilters ? "Try a different date, price or category." : `Nothing is announced in ${escapeHtml(where)} yet.`}</p>
      ${hasFilters ? '<button class="btn btn-ghost" type="button" data-clear-filters>Clear filters</button> ' : ""}
      <a class="btn btn-primary" href="#/host/new">Announce an event</a>
    </div>`;
  } else {
    $("eventGrid").innerHTML = state.events.map(eventCard).join("");
  }
  $("loadMoreBtn").classList.toggle("hidden", !state.hasMore || state.exploreView === "map");
  $("eventGrid").classList.toggle("hidden", state.exploreView === "map");
  $("mapView").classList.toggle("hidden", state.exploreView !== "map");
  if (state.exploreView === "map") plotExploreMap();
  renderRecent();
}

async function plotExploreMap() {
  try {
    const m = await getMap("exploreMap", TWIN, 11);
    m.layer.clearLayers();
    const pts = [];
    for (const ev of state.events) {
      if (ev.lat == null) continue;
      pts.push([ev.lat, ev.lng]);
      L.marker([ev.lat, ev.lng], { icon: pinIcon(catOf(ev.category)), title: ev.title })
        .bindPopup(
          `<a class="pop-title" href="#/event/${ev.id}">${escapeHtml(ev.title)}</a>${escapeHtml(fmtDate(ev.startsAt))}<br>${escapeHtml([ev.venue, ev.area].filter(Boolean).join(", "))}<br><strong>${escapeHtml(priceLabel(ev.price))}</strong>${awayText(ev) ? ` · ${awayText(ev)}` : ""}`
        )
        .addTo(m.layer);
    }
    if (state.pos) L.marker([state.pos.lat, state.pos.lng], { icon: meIcon(), title: "You" }).addTo(m.layer);
    if (pts.length) m.map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 });
  } catch (err) {
    $("exploreMap").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

$("viewToggle").addEventListener("click", (e) => {
  const b = e.target.closest("[data-view]");
  if (!b || b.dataset.view === state.exploreView) return;
  state.exploreView = b.dataset.view;
  $("viewToggle").querySelectorAll("[data-view]").forEach((x) => {
    x.classList.toggle("active", x === b);
    x.setAttribute("aria-checked", x === b);
  });
  loadEvents();
});

// ---------- recently viewed (kept on this device) ----------
const loadRecent = () => {
  try {
    return JSON.parse(localStorage.getItem("pp_recent") || "[]");
  } catch {
    return [];
  }
};
function rememberEvent(ev) {
  const list = loadRecent().filter((r) => r.id !== ev.id);
  list.unshift({ id: ev.id, title: ev.title, category: ev.category, startsAt: ev.startsAt, city: ev.city });
  localStorage.setItem("pp_recent", JSON.stringify(list.slice(0, 8)));
}
function renderRecent() {
  const f = state.filters;
  const list = loadRecent();
  const show = list.length && !f.q && !f.category && !f.when && !f.price && !f.savedOnly;
  $("recentBox").classList.toggle("hidden", !show);
  if (!show) return;
  $("recentRow").innerHTML = list
    .map((r) => {
      const cat = catOf(r.category);
      return `<a class="recent-item cat-${cat}" href="#/event/${r.id}"><div class="mini-cover">${svg(CAT_ICONS[cat])}</div><div><strong>${escapeHtml(r.title)}</strong><span>${escapeHtml(fmtDate(r.startsAt))}</span></div></a>`;
    })
    .join("");
}
$("clearRecent").addEventListener("click", () => {
  localStorage.removeItem("pp_recent");
  renderRecent();
});

// ---------- location & maps ----------
const TWIN = [33.65, 73.06];
function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share your location."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve((state.pos = { lat: p.coords.latitude, lng: p.coords.longitude })),
      () => reject(new Error("Location permission was denied. Allow it in your browser to use this.")),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  });
}
function distanceKm(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const fmtKm = (km) => (km < 1 ? `${Math.round(km * 1000)} m away` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`);
const awayText = (ev) => (state.pos && ev.lat != null ? fmtKm(distanceKm(state.pos, ev)) : "");

let leafletPromise = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(css);
      const js = document.createElement("script");
      js.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      js.onload = () => resolve(window.L);
      js.onerror = () => {
        leafletPromise = null;
        reject(new Error("The map couldn't load. Check your internet connection."));
      };
      document.head.appendChild(js);
    });
  }
  return leafletPromise;
}
const tileUrl = () => `https://{s}.basemaps.cartocdn.com/${document.documentElement.dataset.theme === "dark" ? "dark_all" : "light_all"}/{z}/{x}/{y}{r}.png`;
const maps = {};
async function getMap(id, center = TWIN, zoom = 12) {
  const L = await loadLeaflet();
  const el = $(id);
  if (!el) throw new Error("Map area missing.");
  let m = maps[id];
  if (m && m.map.getContainer() !== el) {
    m.map.remove(); // the page was re-drawn: start a fresh map in the new element
    delete maps[id];
    m = null;
  }
  if (!m) {
    const map = L.map(el, { scrollWheelZoom: false }).setView(center, zoom);
    const tiles = L.tileLayer(tileUrl(), {
      maxZoom: 19,
      subdomains: "abcd",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(map);
    m = maps[id] = { map, tiles, layer: L.layerGroup().addTo(map) };
  }
  const mine = m;
  setTimeout(() => {
    if (maps[id] === mine && mine.map.getContainer().isConnected) mine.map.invalidateSize();
  }, 60);
  return m;
}
const pinIcon = (cat, uni = false) =>
  L.divIcon({ className: "", html: `<div class="pin ${uni ? "pin-uni" : `cat-${cat}`}">${svg(uni ? CAT_ICONS.Education : CAT_ICONS[cat])}</div>`, iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28] });
const meIcon = () => L.divIcon({ className: "", html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
const directionsUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

// Event page map: event pin + (optional) your live position, distance and directions.
let liveWatch = null;
let liveMarker = null;
function stopLiveLocation() {
  if (liveWatch !== null) navigator.geolocation.clearWatch(liveWatch);
  liveWatch = null;
  liveMarker = null;
}
async function loadEventMap(ev) {
  if (ev.lat == null || !$("eventMap")) return;
  try {
    const m = await getMap("eventMap", [ev.lat, ev.lng], 15);
    m.layer.clearLayers();
    m.map.setView([ev.lat, ev.lng], 15);
    L.marker([ev.lat, ev.lng], { icon: pinIcon(catOf(ev.category)), title: ev.venue }).bindPopup(`<strong>${escapeHtml(ev.venue)}</strong><br>${escapeHtml([ev.area, ev.city].filter(Boolean).join(", "))}`).addTo(m.layer);
    liveMarker = null;
    if (state.pos) updateLive(ev, state.pos, false);
  } catch (err) {
    $("eventMap").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}
function updateLive(ev, pos, fit) {
  const m = maps.eventMap;
  if (!m) return;
  if (!liveMarker) liveMarker = L.marker([pos.lat, pos.lng], { icon: meIcon(), title: "You are here", zIndexOffset: 1000 }).addTo(m.layer);
  else liveMarker.setLatLng([pos.lat, pos.lng]);
  if (fit) m.map.fitBounds([[pos.lat, pos.lng], [ev.lat, ev.lng]], { padding: [40, 40], maxZoom: 16 });
  const out = $("distanceOut");
  if (out) out.textContent = fmtKm(distanceKm(pos, ev));
}
function startLiveLocation(ev, btn) {
  if (!navigator.geolocation) return toast("This browser can't share your location.", "error");
  if (liveWatch !== null) {
    stopLiveLocation();
    btn.textContent = "Show my live location";
    if (maps.eventMap) {
      maps.eventMap.layer.clearLayers();
      loadEventMap(ev);
    }
    return;
  }
  let first = true;
  btn.textContent = "Locating…";
  liveWatch = navigator.geolocation.watchPosition(
    (p) => {
      state.pos = { lat: p.coords.latitude, lng: p.coords.longitude };
      updateLive(ev, state.pos, first);
      if (first) btn.textContent = "Stop sharing my location";
      first = false;
    },
    () => {
      stopLiveLocation();
      btn.textContent = "Show my live location";
      toast("Location permission was denied. Allow it in your browser to see your live position.", "error");
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
  );
}

async function loadMeta() {
  try {
    state.meta = await api("/meta");
  } catch {
    state.meta = state.meta || { counts: [], universities: [], areas: null };
  }
  renderChips();
  return state.meta;
}
const ensureMeta = async () => (state.meta?.universities ? state.meta : loadMeta());

function renderChips() {
  const counts = state.meta?.counts || [];
  const n = (cat) => counts.filter((c) => (!cat || c.category === cat) && (!state.city || c.city === state.city)).reduce((s, c) => s + c.n, 0);
  const chip = (cat, label) => {
    const active = state.filters.category === cat;
    return `<button type="button" class="cat-chip ${cat ? `cat-${cat}` : ""} ${active ? "active" : ""}" data-category="${cat}" aria-pressed="${active}">${cat ? '<span class="dot"></span>' : ""}${label}<span class="n">${n(cat)}</span></button>`;
  };
  $("categoryChips").innerHTML = chip("", "All") + CATEGORIES.map((c) => chip(c, c)).join("");
}

$("categoryChips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-category]");
  if (!b) return;
  state.filters.category = b.dataset.category;
  renderChips();
  loadEvents();
});

let searchTimer;
$("searchInput").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.filters.q = $("searchInput").value.trim();
    loadEvents();
  }, 300);
});
$("searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  clearTimeout(searchTimer);
  state.filters.q = $("searchInput").value.trim();
  loadEvents();
});

function setCity(city) {
  state.city = city;
  localStorage.setItem("pp_city", city);
  renderHeader();
  renderChips();
  if (state.route.name !== "explore") {
    state.staleEvents = true;
    location.hash = "#/";
  } else loadEvents();
}
$("citySelect").addEventListener("change", () => setCity($("citySelect").value));
$("citySegment").addEventListener("click", (e) => {
  const b = e.target.closest("[data-city]");
  if (b) setCity(b.dataset.city);
});

[["whenFilter", "when"], ["priceFilter", "price"], ["sortFilter", "sort"]].forEach(([id, key]) =>
  $(id).addEventListener("change", async () => {
    if (id === "sortFilter" && $(id).value === "near" && !state.pos) {
      try {
        await locate();
      } catch (err) {
        toast(err.message, "error");
        $(id).value = state.filters.sort;
        return;
      }
    }
    state.filters[key] = $(id).value;
    loadEvents();
  })
);
$("savedToggle").addEventListener("click", () => {
  state.filters.savedOnly = !state.filters.savedOnly;
  $("savedToggle").setAttribute("aria-pressed", state.filters.savedOnly);
  loadEvents();
});
$("loadMoreBtn").addEventListener("click", () => busy($("loadMoreBtn"), () => loadEvents({ append: true })));

document.addEventListener("click", (e) => {
  const save = e.target.closest("[data-save]");
  if (save) {
    e.preventDefault();
    e.stopPropagation();
    const id = Number(save.dataset.save);
    const on = !state.saved.has(id);
    on ? state.saved.add(id) : state.saved.delete(id);
    saveSaved();
    document.querySelectorAll(`[data-save="${id}"]`).forEach((b) => {
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
      b.setAttribute("aria-label", on ? "Remove from saved" : "Save event");
      const label = b.querySelector("[data-label]");
      if (label) label.textContent = on ? " Saved" : " Save";
    });
    toast(on ? "Saved. Find it under “Saved” on Explore." : "Removed from saved.");
    return;
  }
  if (e.target.closest("[data-clear-filters]")) {
    Object.assign(state.filters, { q: "", category: "", when: "", price: "", savedOnly: false });
    $("searchInput").value = "";
    $("whenFilter").value = "";
    $("priceFilter").value = "";
    $("savedToggle").setAttribute("aria-pressed", "false");
    renderChips();
    loadEvents();
  }
});

// ---------- event page ----------
const detail = { ev: null, qty: 1 };

async function showEvent(id) {
  const box = $("eventDetail");
  if (detail.promo && detail.promo.eventId !== id) detail.promo = null;
  if (extrasFor !== id) extrasFor = null;
  const cached = state.events.find((e) => e.id === id);
  if (cached) {
    detail.ev = cached;
    renderEventDetail();
  } else box.innerHTML = '<div class="skeleton" style="height:220px"></div>';
  try {
    const { event } = await api(`/events/${id}`);
    if (state.route.name !== "event" || Number(state.route.params[0]) !== id) return;
    detail.ev = event;
    rememberEvent(event);
    renderEventDetail();
  } catch (err) {
    if (!cached) box.innerHTML = `<a class="back-link" href="#/">${svg(ICON.back)} All events</a><div class="card empty-state"><h2>Event not found</h2><p>${escapeHtml(err.message)}</p><a class="btn btn-primary" href="#/">Browse events</a></div>`;
  }
}

const unitPrice = (ev) => (detail.promo && detail.promo.eventId === ev.id ? Math.round((ev.price * (100 - detail.promo.percentOff)) / 100) : Number(ev.price));
function bookingCard(ev) {
  const s = seatInfo(ev);
  const myWait = state.waitlist.find((w) => w.eventId === ev.id);
  const started = ev.startsAt && new Date(ev.startsAt).getTime() <= now();
  const free = Number(ev.price) === 0;
  const head = `<div><div class="book-price">${escapeHtml(priceLabel(ev.price))} ${free ? "" : "<small>per ticket</small>"}</div>
    <div class="small muted">${escapeHtml(ev.type || "General")} admission</div></div>`;

  if (ev.status === "cancelled") return `<div class="book-card">${head}<div class="notice notice-danger">This event was cancelled by the announcer. All tickets were refunded.</div></div>`;
  if (started) return `<div class="book-card">${head}<div class="notice notice-warn">Ticket sales have closed — this event has started.</div></div>`;

  const offered = myWait?.status === "offered";
  if (s.left === 0 && !offered) {
    return `<div class="book-card">${head}
      <div class="notice notice-warn"><strong>Sold out.</strong> Join the waitlist — if a seat frees up, we hold it for you for 30 minutes.</div>
      ${
        myWait
          ? `<div class="notice notice-ok">You're <strong>#${myWait.position}</strong> on the waitlist.</div>
             <button class="btn btn-ghost btn-block" type="button" data-leave-wait="${ev.id}">Leave waitlist</button>`
          : `<button class="btn btn-primary btn-block" type="button" data-join-wait="${ev.id}">Join waitlist</button>`
      }
      ${ev.waiting ? `<p class="small muted center" style="margin:0">${ev.waiting} ${ev.waiting === 1 ? "person is" : "people are"} waiting</p>` : ""}
    </div>`;
  }

  const max = offered ? Math.max(1, Math.min(5, s.left + 1)) : Math.min(5, s.left);
  detail.qty = Math.max(1, Math.min(detail.qty, max));
  return `<div class="book-card">${head}
    ${offered ? `<div class="notice notice-warn"><strong>A seat is held for you.</strong> Book it before the hold runs out.</div>` : ""}
    <div class="seat-bar ${s.cls}"><span style="width:${s.pct}%"></span></div>
    <div class="small ${s.cls ? "urgency" : "muted"}" style="margin-top:-6px">${escapeHtml(s.text)}</div>
    <div class="field"><span class="label">Tickets</span>
      <div class="qty"><button type="button" data-qty="-1" aria-label="One less" ${detail.qty <= 1 ? "disabled" : ""}>−</button>
      <output id="qtyOut" aria-live="polite">${detail.qty}</output>
      <button type="button" data-qty="1" aria-label="One more" ${detail.qty >= max ? "disabled" : ""}>+</button></div>
    </div>
    ${
      free || unitPrice(ev) === 0
        ? ""
        : `<div class="field"><label for="cardNumber">Card number <span class="muted">(sandbox)</span></label>
      <input id="cardNumber" type="text" inputmode="numeric" autocomplete="off" value="${escapeHtml(detail.card || "4242 4242 4242 4242")}" />
      <small class="hint">Test card — no real money. 4000 0000 0000 0002 is declined.</small></div>`
    }
    ${
      free
        ? ""
        : detail.promo
          ? `<div class="promo-applied"><span><strong>${escapeHtml(detail.promo.code)}</strong> · ${detail.promo.percentOff}% off</span><button class="link-btn" type="button" data-promo-remove>Remove</button></div>`
          : `<div class="field"><span class="label">Promo code</span><div class="promo-row"><input id="promoInput" type="text" maxlength="20" placeholder="Have a code?" aria-label="Promo code" autocapitalize="characters" /><button class="btn btn-ghost btn-sm" type="button" data-promo-apply>Apply</button></div></div>`
    }
    <div class="total-row"><span>Total</span><span>${detail.promo ? `<span class="strike">${escapeHtml(pkr(ev.price * detail.qty))}</span>` : ""}${escapeHtml(priceLabel(unitPrice(ev) * detail.qty))}</span></div>
    <button id="payBtn" class="btn btn-primary btn-block" type="button">${free || unitPrice(ev) === 0 ? "Get free tickets" : "Book now"}</button>
    <p class="small muted center" style="margin:0">Instant e-ticket with a live QR that works offline.</p>
  </div>`;
}

function renderEventDetail() {
  const ev = detail.ev;
  if (!ev) return;
  const cat = catOf(ev.category);
  document.title = `${ev.title} · PulsePass`;
  const saved = state.saved.has(ev.id);
  const when = ev.startsAt ? fmtLongDate(ev.startsAt) : "Date to be announced";
  const time = ev.startsAt ? `${fmtTime(ev.startsAt)}${ev.endsAt ? ` – ${fmtTime(ev.endsAt)}` : ""} (PKT) · ${relTime(ev.startsAt)}` : "";
  const place = [ev.venue, ev.area, ev.city].filter(Boolean).join(", ");
  const canEdit = state.user && (isAdmin() || state.user.id === ev.organiserId) && ev.status === "active";
  $("eventDetail").innerHTML = `
    <a class="back-link" href="#/">${svg(ICON.back)} All events</a>
    ${coverHtml(ev, "event-hero")}
    <div class="event-layout cat-${cat}">
      <div>
        <div class="card-meta">${escapeHtml(cat)} · ${escapeHtml(ev.city || "")}</div>
        <h1 class="event-title">${escapeHtml(ev.title)}</h1>
        ${ev.universityId ? `<p><a class="chip chip-uni" href="#/campus/${ev.universityId}">${svg(CAT_ICONS.Education)} At ${escapeHtml(ev.universityName || ev.universityShort)}</a></p>` : ""}
        ${ev.rating ? `<button class="btn btn-ghost btn-sm" type="button" data-reviews><span class="stars">${stars(ev.rating)}</span> ${ev.rating} · ${ev.reviewCount} verified review${ev.reviewCount === 1 ? "" : "s"}</button>` : ""}
        <div class="facts">
          <div class="fact"><div class="fact-ico">${svg(ICON.cal)}</div><div><strong>${escapeHtml(when)}</strong><span>${escapeHtml(time)}</span></div></div>
          <div class="fact"><div class="fact-ico">${svg(ICON.pin)}</div><div><strong>${escapeHtml(ev.venue)}</strong><span>${escapeHtml([ev.area, ev.city].filter(Boolean).join(", "))} · <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}" target="_blank" rel="noopener">Open in Maps</a></span></div></div>
          ${ev.organiserName ? `<div class="fact"><div class="fact-ico">${svg(ICON.user)}</div><div><strong>Announced by <a href="#/organiser/${ev.organiserId}">${escapeHtml(ev.organiserName)}</a></strong><span>See all their events</span></div></div>` : ""}
        </div>
        <h2>About this event</h2>
        <p class="about">${escapeHtml(ev.description || "The announcer hasn't added a description yet.")}</p>
        ${
          ev.lat != null
            ? `<div class="map-card"><h2>Location</h2><div id="eventMap" class="map map-event"></div>
          <div class="map-tools">
            <button class="btn btn-secondary btn-sm" type="button" data-live-loc>${liveWatch !== null ? "Stop sharing my location" : "Show my live location"}</button>
            <a class="btn btn-ghost btn-sm" href="${directionsUrl(ev.lat, ev.lng)}" target="_blank" rel="noopener">Get directions</a>
            <span id="distanceOut" class="distance">${awayText(ev)}</span>
          </div></div>`
            : ""
        }
        <div class="share-row">
          ${ev.organiserName && state.user?.id !== ev.organiserId ? `<button class="btn btn-secondary btn-sm" type="button" data-ask>Ask the announcer</button>` : ""}
          <button class="btn btn-ghost btn-sm" type="button" data-share>${svg(ICON.share)} Share</button>
          <button class="btn btn-ghost btn-sm" type="button" data-save="${ev.id}" aria-pressed="${saved}">${svg(ICON.heart)}<span data-label> ${saved ? "Saved" : "Save"}</span></button>
          ${ev.startsAt ? `<button class="btn btn-ghost btn-sm" type="button" data-ics-event>${svg(ICON.cal)} Add to calendar</button>` : ""}
          ${canEdit ? `<a class="btn btn-secondary btn-sm" href="#/host/edit/${ev.id}">Edit event</a> <button class="btn btn-secondary btn-sm" type="button" data-manage="${ev.id}">Message guests &amp; promo codes</button>` : ""}
          ${isAdmin() ? `<button class="btn btn-ghost btn-sm" type="button" data-feature="${ev.featured ? 0 : 1}">${ev.featured ? "Remove from Featured" : "Feature on homepage"}</button>` : ""}
        </div>
        <div id="eventUpdates"></div>
      </div>
      <aside id="bookingBox">${bookingCard(ev)}</aside>
    </div>
    <div id="similarBox" class="similar hidden">
      <div class="section-head"><h2>You might also like</h2></div>
      <div id="similarGrid" class="event-grid"></div>
    </div>`;
  loadEventExtras(ev);
  loadEventMap(ev);
}

$("eventDetail").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "promoInput") {
    e.preventDefault();
    $("eventDetail").querySelector("[data-promo-apply]")?.click();
  }
});
let extrasFor = null;
async function loadEventExtras(ev) {
  if (extrasFor === ev.id && $("eventUpdates").dataset.html) {
    $("eventUpdates").innerHTML = $("eventUpdates").dataset.html;
    $("similarGrid").innerHTML = $("similarGrid").dataset.html || "";
    $("similarBox").classList.toggle("hidden", !$("similarGrid").dataset.html);
    return;
  }
  extrasFor = ev.id;
  try {
    const p = new URLSearchParams({ category: catOf(ev.category), exclude: ev.id, limit: 4 });
    const [{ updates }, sim] = await Promise.all([api(`/events/${ev.id}/updates`), api(`/events?${p}`)]);
    let similar = sim.events;
    if (similar.length < 4) {
      const more = await api(`/events?${new URLSearchParams({ city: ev.city, exclude: ev.id, limit: 8, sort: "popular" })}`);
      similar = similar.concat(more.events.filter((x) => !similar.some((y) => y.id === x.id))).slice(0, 4);
    }
    if (detail.ev?.id !== ev.id) return;
    const uh = updates.length
      ? `<h2 style="margin-top:28px">Updates from the announcer</h2><div class="updates">${updates.map((u) => `<div class="update"><time>${escapeHtml(fmtDate(u.createdAt))}</time><p>${escapeHtml(u.message)}</p></div>`).join("")}</div>`
      : "";
    const sh = similar.map(eventCard).join("");
    $("eventUpdates").innerHTML = $("eventUpdates").dataset.html = uh;
    $("similarGrid").innerHTML = $("similarGrid").dataset.html = sh;
    $("similarBox").classList.toggle("hidden", !sh);
  } catch {}
}

$("eventDetail").addEventListener("input", (e) => {
  if (e.target.id === "cardNumber") detail.card = e.target.value;

});
$("eventDetail").addEventListener("click", (e) => {
  const ev = detail.ev;
  const q = e.target.closest("[data-qty]");
  if (q) {
    detail.qty = Math.max(1, detail.qty + Number(q.dataset.qty));
    $("bookingBox").innerHTML = bookingCard(ev);
    return;
  }
  if (e.target.closest("#payBtn")) return book();
  const live = e.target.closest("[data-live-loc]");
  if (live) return startLiveLocation(ev, live);
  if (e.target.closest("[data-ask]")) return requireLogin("Sign in to message the announcer.", () => openCompose({ mode: "event", ev }));
  const apply = e.target.closest("[data-promo-apply]");
  if (apply)
    return busy(apply, async () => {
      const code = $("promoInput").value.trim();
      if (!code) throw new Error("Type a promo code first.");
      const r = await api(`/events/${ev.id}/promo-check`, { method: "POST", body: { code } });
      detail.promo = { ...r, eventId: ev.id };
      $("bookingBox").innerHTML = bookingCard(ev);
      toast(`${r.percentOff}% off applied.`, "success");
    });
  if (e.target.closest("[data-promo-remove]")) {
    detail.promo = null;
    $("bookingBox").innerHTML = bookingCard(ev);
    return;
  }
  const feat = e.target.closest("[data-feature]");
  if (feat)
    return busy(feat, async () => {
      const r = await api(`/admin/events/${ev.id}`, { method: "PATCH", body: { featured: feat.dataset.feature === "1" } });
      detail.ev = { ...ev, featured: r.featured };
      toast(r.featured ? "Now featured on the homepage." : "Removed from Featured.", "success");
      state.staleEvents = true;
      renderEventDetail();
    });
  const manage = e.target.closest("[data-manage]");
  if (manage) return openManage(ev.id, ev.title);
  const join = e.target.closest("[data-join-wait]");
  if (join) return requireLogin("Sign in to join the waitlist.", () => busy(join, () => joinWaitlist(ev.id)));
  const leave = e.target.closest("[data-leave-wait]");
  if (leave) return busy(leave, () => leaveWaitlist(ev.id));
  if (e.target.closest("[data-reviews]")) return showReviews(ev.id, ev.title);
  if (e.target.closest("[data-share]")) return shareEvent(ev);
  if (e.target.closest("[data-ics-event]"))
    return downloadIcs({ uid: `event-${ev.id}`, title: ev.title, startsAt: ev.startsAt, endsAt: ev.endsAt, location: [ev.venue, ev.area, ev.city].filter(Boolean).join(", "), note: `${location.origin}/#/event/${ev.id}` });
});

function requireLogin(reason, fn) {
  if (state.user) return fn();
  const before = location.hash;
  openAuth({
    reason,
    then: async () => {
      // Continue the action first (the page is still showing), then refresh for the signed-in view.
      await fn();
      if (location.hash === before) render(true);
    },
  });
}

function book() {
  const ev = detail.ev;
  requireLogin(`Sign in to book “${ev.title}”.`, () =>
    busy($("payBtn"), async () => {
      const data = await api("/orders", {
        method: "POST",
        body: {
          eventId: ev.id,
          qty: detail.qty,
          cardNumber: ($("cardNumber")?.value || "").replace(/\s+/g, ""),
          ...(detail.promo?.eventId === ev.id ? { promoCode: detail.promo.code } : {}),
        },
      });
      toast(`Booked! ${data.tickets.length} ticket${data.tickets.length > 1 ? "s" : ""}${data.total ? ` · ${pkr(data.total)}` : ""}`, "success");
      state.staleEvents = true;
      state.waitlist = state.waitlist.filter((w) => w.eventId !== ev.id);
      renderOfferBanner();
      detail.qty = 1;
      detail.promo = null;
      location.hash = `#/tickets/${data.tickets[0].id}`;
    })
  );
}

async function shareEvent(ev) {
  const url = ev.url || `${location.origin}/#/event/${ev.id}`;
  const text = ev.startsAt ? `${ev.title} — ${fmtDate(ev.startsAt)} at ${ev.venue}, ${ev.city}` : `${ev.title} — events in ${ev.city} on PulsePass`;
  if (navigator.share) {
    try {
      await navigator.share({ title: ev.title, text, url });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast("Link copied — paste it anywhere to share.", "success");
  } catch {
    prompt("Copy this link:", url);
  }
}

// ---------- announcer profile ----------
async function showOrganiser(id) {
  const box = $("organiserDetail");
  box.innerHTML = '<div class="skeleton" style="height:160px"></div>';
  try {
    const { organiser: o, stats, events } = await api(`/organisers/${id}`);
    document.title = `${o.name} · PulsePass`;
    box.innerHTML = `<a class="back-link" href="#/">${svg(ICON.back)} All events</a>
      <div class="org-head"><div class="org-avatar">${escapeHtml(initials(o.name))}</div>
        <div><p class="eyebrow">Announcer</p><h1 style="margin:0 0 6px">${escapeHtml(o.name)}</h1>
          <div class="org-stats">
            <span><strong>${stats.events}</strong>events</span>
            <span><strong>${Number(stats.guests).toLocaleString()}</strong>tickets sold</span>
            ${stats.rating ? `<span><strong><span class="stars">★</span> ${stats.rating}</strong>${stats.reviews} verified review${stats.reviews === 1 ? "" : "s"}</span>` : ""}
            <span><strong>${escapeHtml(fmt(o.since, { month: "short", year: "numeric" }))}</strong>on PulsePass since</span>
          </div></div>
        <button class="btn btn-ghost btn-sm" type="button" data-share-org style="margin-left:auto">${svg(ICON.share)} Share profile</button>
      </div>
      <div class="section-head"><h2>Upcoming events</h2></div>
      <div class="event-grid">${events.length ? events.map(eventCard).join("") : '<div class="card empty-state" style="grid-column:1/-1"><p>No upcoming events right now.</p></div>'}</div>`;
    box.querySelector("[data-share-org]").addEventListener("click", () =>
      shareEvent({ id: null, title: o.name, startsAt: null, venue: "PulsePass announcer", city: "Islamabad & Rawalpindi", url: `${location.origin}/#/organiser/${o.id}` })
    );
  } catch (err) {
    box.innerHTML = `<a class="back-link" href="#/">${svg(ICON.back)} All events</a><div class="card empty-state"><h2>Announcer not found</h2><p>${escapeHtml(err.message)}</p></div>`;
  }
}

// ---------- waitlist ----------
async function loadWaitlist() {
  if (!state.user || !navigator.onLine) return;
  try {
    state.waitlist = (await api("/waitlist/mine")).waitlist;
  } catch {
    state.waitlist = [];
  }
  renderOfferBanner();
  renderWaitlistBox();
}
async function joinWaitlist(eventId) {
  const { status } = await api(`/events/${eventId}/waitlist`, { method: "POST" });
  await loadWaitlist();
  toast(status === "offered" ? "Good news — a seat is held for you right now!" : "You're on the waitlist. We'll hold the next free seat for you.", "success");
  if (state.route.name === "event") showEvent(eventId);
}
async function leaveWaitlist(eventId) {
  await api(`/events/${eventId}/waitlist`, { method: "DELETE" });
  await loadWaitlist();
  toast("You left the waitlist.");
  if (state.route.name === "event") showEvent(eventId);
}

function renderOfferBanner() {
  const offer = state.waitlist.find((w) => w.status === "offered");
  const banner = $("offerBanner");
  if (!offer) return banner.classList.add("hidden");
  const ms = new Date(offer.expiresAt).getTime() - now();
  if (ms <= 0) {
    banner.classList.add("hidden");
    state.waitlist = state.waitlist.filter((w) => w !== offer);
    return;
  }
  const m = Math.floor(ms / 60000);
  const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
  banner.innerHTML = `<span><strong>A seat opened up at ${escapeHtml(offer.title)}.</strong> It's held for you for <strong>${m}:${s}</strong>.</span>
    <a class="btn btn-primary btn-sm" href="#/event/${offer.eventId}">Book it now</a>`;
  banner.classList.remove("hidden");
}

function renderWaitlistBox() {
  const list = state.waitlist;
  $("waitlistBox").classList.toggle("hidden", !list.length);
  $("waitlistList").innerHTML = list
    .map(
      (w) => `<div class="wait-row"><div><a href="#/event/${w.eventId}"><strong>${escapeHtml(w.title)}</strong></a><br>
        <span class="small muted">${w.status === "offered" ? "Seat held for you — book now" : `#${w.position} in line`}</span></div>
        <button class="btn btn-ghost btn-sm" type="button" data-leave-wait="${w.eventId}">Leave</button></div>`
    )
    .join("");
}
$("waitlistList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-leave-wait]");
  if (b) busy(b, () => leaveWaitlist(Number(b.dataset.leaveWait)));
});

// ---------- reviews ----------
async function showReviews(eventId, title) {
  try {
    const { reviews } = await api(`/events/${eventId}/reviews`);
    $("reviewsTitle").textContent = title ? `Reviews · ${title}` : "Reviews";
    $("reviewsList").innerHTML = reviews.length
      ? reviews
          .map(
            (r) => `<div class="review"><span class="stars">${stars(r.rating)}</span> <strong>${escapeHtml(r.name)}</strong>
              <span class="chip chip-success">Verified attendee</span>${r.comment ? `<p>${escapeHtml(r.comment)}</p>` : ""}</div>`
          )
          .join("")
      : '<p class="muted">No reviews yet.</p>';
    $("reviewsDialog").showModal();
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------- calendar ----------
const icsDate = (d) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
function downloadIcs({ uid, title, startsAt, endsAt, location: where, note }) {
  if (!startsAt) return toast("This event has no date yet.", "error");
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : new Date(start.getTime() + 3 * 3600e3);
  const esc = (v) => String(v || "").replace(/[\\,;]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PulsePass//Events//EN", "BEGIN:VEVENT",
    `UID:${uid}@pulsepass`, `DTSTAMP:${icsDate(Date.now())}`, `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`,
    `SUMMARY:${esc(title)}`, `LOCATION:${esc(where)}`, `DESCRIPTION:${esc(note)}`,
    "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", `DESCRIPTION:${esc(title)} starts in 2 hours`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  download(new Blob([ics], { type: "text/calendar" }), `${title.replace(/[^\w]+/g, "-")}.ics`);
  toast("Calendar file downloaded — open it to add the event with a 2-hour reminder.", "success");
}

// ---------- tickets & offline QR wallet ----------
// The phone gets a per-ticket key once, then makes a fresh code every 30 s by itself (HMAC-SHA256,
// like a 2-factor app). Tickets + keys are stored on the device, so the QR works with no signal.
const walletKey = () => `pp_wallet_${state.user?.id}`;
function loadWallet() {
  try {
    return JSON.parse(localStorage.getItem(walletKey())) || { tickets: [], keys: {} };
  } catch {
    return { tickets: [], keys: {} };
  }
}
function saveWallet(w) {
  try {
    localStorage.setItem(walletKey(), JSON.stringify(w));
  } catch {}
}
const b64urlToBytes = (s) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const bytesToB64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const canMakeCodes = () => !!(window.crypto && crypto.subtle);
async function makeOfflineCode(ticketId, keyB64, slot) {
  const key = await crypto.subtle.importKey("raw", b64urlToBytes(keyB64), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ticketId}|${slot}`));
  return `${ticketId}.${slot}.${bytesToB64url(sig).slice(0, 22)}`;
}

const isPast = (t) => t.startsAt && new Date(t.endsAt || t.startsAt).getTime() + (t.endsAt ? 0 : 6 * 3600e3) < now();

async function loadTickets(selectId) {
  let tickets;
  try {
    tickets = (await api("/tickets/mine")).tickets;
    const w = loadWallet();
    w.tickets = tickets;
    for (const id of Object.keys(w.keys)) if (!tickets.some((t) => t.id === id && t.status === "valid")) delete w.keys[id];
    saveWallet(w);
    state.offlineTickets = false;
  } catch (err) {
    if (navigator.onLine && !/fetch|network/i.test(err.message)) return toast(err.message, "error");
    tickets = loadWallet().tickets;
    state.offlineTickets = true;
  }
  state.tickets = tickets;
  const keep = selectId || state.selectedTicket;
  const firstUseful = tickets.find((t) => t.status === "valid" && !isPast(t) && t.eventStatus !== "cancelled") || tickets[0];
  state.selectedTicket = tickets.some((t) => t.id === keep) ? keep : firstUseful?.id || null;
  renderTicketList();
  await renderPass();
}

function ticketRow(t) {
  const cat = catOf(t.category);
  const status =
    t.eventStatus === "cancelled" ? '<span class="chip chip-danger">Cancelled</span>'
    : t.status === "valid" ? '<span class="chip chip-success">Valid</span>'
    : t.status === "used" ? '<span class="chip chip-primary">Checked in</span>'
    : '<span class="chip">Refunded</span>';
  return `<button type="button" class="ticket-row cat-${cat} ${t.id === state.selectedTicket ? "selected" : ""} ${isPast(t) || t.status === "refunded" ? "past" : ""}" data-ticket="${escapeHtml(t.id)}">
    <div class="mini-cover">${t.startsAt ? `<div><span>${escapeHtml(monShort(t.startsAt))}</span><b>${escapeHtml(dayNum(t.startsAt))}</b></div>` : svg(CAT_ICONS[cat])}</div>
    <div class="t-main"><div class="t-title">${escapeHtml(t.eventTitle)}</div>
      <div class="t-sub">${escapeHtml(fmtDate(t.startsAt))} · ${escapeHtml(t.area || t.venue || "")}${t.city ? `, ${escapeHtml(t.city)}` : ""}</div></div>
    ${status}
  </button>`;
}

function renderTicketList() {
  const list = state.tickets;
  if (!list.length) {
    $("ticketList").innerHTML = `<div class="card empty-state"><h3>No tickets yet</h3><p>When you book an event, your ticket appears here — ready to scan at the door.</p><a class="btn btn-primary" href="#/">Find an event</a></div>`;
    return;
  }
  const upcoming = list.filter((t) => t.status === "valid" && !isPast(t) && t.eventStatus !== "cancelled");
  const rest = list.filter((t) => !upcoming.includes(t));
  $("ticketList").innerHTML =
    (state.offlineTickets ? '<div class="notice notice-warn">Offline — showing tickets saved on this device. QR codes still work.</div>' : "") +
    (upcoming.length ? `<p class="list-label">Upcoming</p>${upcoming.map(ticketRow).join("")}` : "") +
    (rest.length ? `<p class="list-label">Past &amp; other</p>${rest.map(ticketRow).join("")}` : "");
}
$("ticketList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ticket]");
  if (!b) return;
  state.selectedTicket = b.dataset.ticket;
  history.replaceState(null, "", `#/tickets/${encodeURIComponent(b.dataset.ticket)}`);
  state.route = parseRoute();
  renderTicketList();
  renderPass();
  if (matchMedia("(max-width: 980px)").matches) $("passPanel").scrollIntoView({ behavior: "smooth", block: "start" });
});

const currentTicket = () => state.tickets.find((t) => t.id === state.selectedTicket);

function drawQr(text) {
  state.liveQrToken = text;
  $("qrCodeBox").innerHTML = "";
  if (window.QRCode) new QRCode($("qrCodeBox"), { text, width: 170, height: 170, correctLevel: QRCode.CorrectLevel.M });
  else $("qrCodeBox").innerHTML = `<div class="qr-void small">${escapeHtml(text)}</div>`;
}
const slotNow = () => Math.floor((Date.now() + (state.qrKey?.offset || 0)) / 1000 / (state.qrKey?.slotSeconds || 30));
async function refreshOfflineCode(force = false) {
  const k = state.qrKey;
  if (!k) return;
  const slot = slotNow();
  if (!force && slot === state.qrSlot) return;
  state.qrSlot = slot;
  const code = await makeOfflineCode(k.ticketId, k.key, slot);
  if (state.qrKey === k) drawQr(code);
}

async function renderPass() {
  const t = currentTicket();
  state.qrKey = null;
  state.qrSlot = null;
  state.qrExpiresAt = 0;
  state.liveQrToken = "";
  $("qrCodeBox").innerHTML = "";
  $("reviewForm").classList.add("hidden");
  $("passOffline").textContent = "";
  $("passNote").textContent = "";
  $("passPanel").classList.toggle("hidden", !t);
  if (!t) return;
  const cat = catOf(t.category);
  $("passCategory").textContent = `${cat} · ${t.city || ""}`;
  $("passTitle").textContent = t.eventTitle;
  $("passMeta").textContent = `${fmtDate(t.startsAt)} · ${[t.venue, t.area].filter(Boolean).join(", ")}`;
  $("passId").textContent = t.id;
  $("passHolder").textContent = t.owner;
  $("passType").textContent = t.type || "General";
  $("passPrice").textContent = priceLabel(t.price);
  if (t.transferredFrom) $("passNote").textContent = `Sent to you by ${t.transferredFrom}.`;
  const cancelled = t.eventStatus === "cancelled";
  const status = $("passStatus");
  status.textContent = cancelled ? "Event cancelled" : { valid: "Valid", used: "Checked in", refunded: "Refunded" }[t.status] || t.status;
  status.className = `chip ${cancelled ? "chip-danger" : t.status === "valid" ? "chip-success" : t.status === "used" ? "chip-primary" : ""}`;
  const valid = t.status === "valid" && !cancelled;
  ["calendarBtn", "directionsBtn"].forEach((id) => ($(id).disabled = false));
  ["refundBtn", "transferBtn"].forEach((id) => ($(id).disabled = !valid || isPast(t) || !navigator.onLine));
  ["copyTokenBtn", "printBtn"].forEach((id) => ($(id).disabled = !valid));

  if (!valid) {
    $("qrCodeBox").innerHTML =
      t.status === "used" ? '<div class="qr-void ok">✓ CHECKED IN</div>' : `<div class="qr-void">${cancelled ? "EVENT CANCELLED<br><small>Refunded</small>" : "REFUNDED"}</div>`;
    if (t.status === "used") {
      $("reviewForm").classList.remove("hidden");
      $("reviewTitle").textContent = t.reviewed ? "Thanks for your review — update it anytime" : "You were there. How was it?";
    }
    return;
  }

  const wallet = loadWallet();
  let keyInfo = null;
  try {
    const qr = await api(`/tickets/${encodeURIComponent(t.id)}/qr`);
    if (currentTicket()?.id !== t.id) return;
    if (!qr.token) return loadTickets();
    keyInfo = { key: qr.key, offset: qr.serverTime - Date.now(), slotSeconds: qr.slotSeconds };
    wallet.keys[t.id] = keyInfo;
    saveWallet(wallet);
    if (!canMakeCodes() || !qr.key) {
      state.qrSlotSeconds = qr.slotSeconds;
      state.qrExpiresAt = Date.now() + qr.secondsLeft * 1000;
      return drawQr(qr.token);
    }
  } catch (err) {
    keyInfo = wallet.keys[t.id];
    if (!keyInfo) return toast(`Can't load the QR: ${err.message}`, "error");
  }
  if (!canMakeCodes()) return toast("This browser can't make QR codes offline.", "error");
  state.qrKey = { ticketId: t.id, ...keyInfo };
  state.qrSlotSeconds = keyInfo.slotSeconds;
  $("passOffline").textContent = navigator.onLine ? "Saved on this device — works without internet" : "Offline mode — code generated on your phone";
  await refreshOfflineCode(true);
}

// Every second: QR countdown + new code each slot; waitlist hold timer.
setInterval(() => {
  renderOfferBanner();
  if (state.route.name !== "tickets") return;
  const slotSec = state.qrSlotSeconds || 30;
  let left;
  if (state.qrKey) {
    const nowSec = (Date.now() + (state.qrKey.offset || 0)) / 1000;
    left = Math.ceil(slotSec - (nowSec % slotSec));
    refreshOfflineCode();
  } else if (state.qrExpiresAt) {
    left = Math.max(0, Math.ceil((state.qrExpiresAt - Date.now()) / 1000));
    if (left === 0 && !document.hidden) {
      state.qrExpiresAt = 0;
      renderPass();
    }
  } else {
    $("qrTimer").textContent = "";
    $("qrTimerBar").style.width = "0%";
    return;
  }
  $("qrTimer").textContent = `New code in ${left}s`;
  $("qrTimerBar").style.width = `${(left / slotSec) * 100}%`;
}, 1000);

$("transferBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (!t) return;
  const email = prompt(`Send ticket ${t.id} (${t.eventTitle}) to a friend.\n\nTheir PulsePass account email:`);
  if (!email) return;
  if (!confirm(`Send this ticket to ${email.trim()}? Your QR for it stops working immediately.`)) return;
  busy($("transferBtn"), async () => {
    const data = await api(`/tickets/${encodeURIComponent(t.id)}/transfer`, { method: "POST", body: { email } });
    toast(`Ticket sent to ${data.to}.`, "success");
    state.selectedTicket = null;
    await loadTickets();
  });
});
$("calendarBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (t) downloadIcs({ uid: t.id, title: t.eventTitle, startsAt: t.startsAt, endsAt: t.endsAt, location: [t.venue, t.area, t.city].filter(Boolean).join(", "), note: `PulsePass ticket ${t.id}. Open PulsePass at the gate to show your live QR.` });
});
$("directionsBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (t) window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([t.venue, t.area, t.city].filter(Boolean).join(", "))}`, "_blank", "noopener");
});
$("copyTokenBtn").addEventListener("click", async () => {
  if (!state.liveQrToken) return toast("This ticket has no live code.", "error");
  try {
    await navigator.clipboard.writeText(state.liveQrToken);
    toast("Code copied. It's valid for about 30 seconds.", "success");
  } catch {
    prompt("Copy this code:", state.liveQrToken);
  }
});
$("printBtn").addEventListener("click", () => window.print());
$("refundBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (!t) return;
  if (!confirm(`Refund ticket ${t.id}${t.price ? ` for ${pkr(t.price)}` : ""}? This can't be undone.`)) return;
  busy($("refundBtn"), async () => {
    const data = await api(`/tickets/${encodeURIComponent(t.id)}/refund`, { method: "POST" });
    toast(data.refunded ? `Refunded ${pkr(data.refunded)} to your sandbox card.` : "Ticket cancelled.", "success");
    state.staleEvents = true;
    await loadTickets(t.id);
  });
});

let chosenRating = 0;
$("starPicker").addEventListener("click", (e) => {
  const b = e.target.closest("[data-star]");
  if (!b) return;
  chosenRating = Number(b.dataset.star);
  $("starPicker").querySelectorAll("[data-star]").forEach((x) => x.classList.toggle("on", Number(x.dataset.star) <= chosenRating));
});
$("reviewForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const t = currentTicket();
  if (!t) return;
  busy($("reviewForm").querySelector("button[type=submit]"), async () => {
    if (!chosenRating) throw new Error("Tap the stars to choose a rating.");
    await api(`/events/${t.eventId}/reviews`, { method: "POST", body: { rating: chosenRating, comment: $("reviewComment").value } });
    toast("Thanks — your verified review is live.", "success");
    $("reviewComment").value = "";
    state.staleEvents = true;
    await loadTickets(t.id);
  });
});

// ---------- announcer (host) ----------
function renderHost(params) {
  const sub = params[0] || "dashboard";
  const tab = sub === "edit" ? "new" : sub;
  document.querySelectorAll("#view-host .tabs a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  document.title = "Announce · PulsePass";
  const host = isHost();
  $("hostGate").classList.toggle("hidden", host);
  document.querySelector("#view-host .tabs").classList.toggle("hidden", !host);
  ["hostDashboard", "hostForm", "hostScan"].forEach((id) => $(id).classList.add("hidden"));
  if (!host) {
    const pending = !!state.user.organiserRequested;
    $("becomeHostBtn").textContent = pending ? "Request sent — waiting for admin" : "Become an announcer";
    $("becomeHostBtn").disabled = pending;
    return;
  }
  if (sub === "new" || sub === "edit") {
    $("hostForm").classList.remove("hidden");
    openEventForm(sub === "edit" ? Number(params[1]) : null);
  } else if (sub === "scan") {
    $("hostScan").classList.remove("hidden");
    loadHostStats();
    setTimeout(() => $("scannerInput").focus(), 50);
  } else {
    $("hostDashboard").classList.remove("hidden");
    loadHostStats();
  }
}

async function becomeHost(btn) {
  await busy(btn, async () => {
    const { user } = await api("/auth/request-organiser", { method: "POST" });
    setSession({ user });
    toast(user.role === "organiser" ? "You're an announcer now — publish your first event!" : "Request sent. The admin will approve it soon.", "success");
    render(true);
  });
}
$("becomeHostBtn").addEventListener("click", () => becomeHost($("becomeHostBtn")));
$("requestOrganiserBtn").addEventListener("click", () => becomeHost($("requestOrganiserBtn")));

async function loadHostStats() {
  try {
    const { totals, events } = await api("/stats/organiser");
    state.hostEvents = events;
    $("stSold").textContent = totals.sold.toLocaleString();
    $("stRevenue").textContent = pkr(totals.revenue);
    $("stCheckins").textContent = totals.checkins.toLocaleString();
    $("stRefunds").textContent = totals.refunds.toLocaleString();
    $("crowdCount").textContent = totals.checkins;
    $("hostEvents").innerHTML = events.length
      ? events
          .map((e) => {
            const pct = Math.round((e.soldCount / e.limit) * 100);
            const ended = e.startsAt && new Date(e.startsAt).getTime() < now();
            const chip = e.status === "cancelled" ? '<span class="chip chip-danger">Cancelled</span>' : ended ? '<span class="chip">Past</span>' : '<span class="chip chip-success">On sale</span>';
            return `<tr>
              <td><a href="#/event/${e.id}"><strong>${escapeHtml(e.title)}</strong></a><br>
                <span class="small muted">${escapeHtml(fmtDate(e.startsAt))} · ${escapeHtml(e.city)}</span> ${chip}</td>
              <td>${e.soldCount}/${e.limit}${e.waiting ? ` <span class="small accent-text">+${e.waiting} waiting</span>` : ""}<div class="progress"><span style="width:${pct}%"></span></div></td>
              <td>${escapeHtml(pkr(e.revenue))}</td>
              <td>${e.checkins}</td>
              <td><div class="row-actions">
                ${e.status === "active" ? `<a class="btn btn-ghost btn-sm" href="#/host/edit/${e.id}">Edit</a>` : ""}
                ${e.status === "active" ? `<button class="btn btn-secondary btn-sm" type="button" data-manage="${e.id}">Message &amp; promos</button>` : ""}
                <button class="btn btn-ghost btn-sm" type="button" data-csv="${e.id}">Guest list</button>
                ${e.status === "active" && !ended ? `<button class="btn btn-danger-ghost btn-sm" type="button" data-cancel-event="${e.id}">Cancel</button>` : ""}
              </div></td></tr>`;
          })
          .join("")
      : `<tr><td colspan="5"><div class="empty-state"><h3>No events yet</h3><p>Announce your first event — it takes about a minute.</p><a class="btn btn-primary" href="#/host/new">Create event</a></div></td></tr>`;
  } catch (err) {
    toast(err.message, "error");
  }
}

$("hostEvents").addEventListener("click", (e) => {
  const manage = e.target.closest("[data-manage]");
  if (manage) {
    const ev = state.hostEvents.find((x) => x.id === Number(manage.dataset.manage));
    return openManage(ev.id, ev.title);
  }
  const csv = e.target.closest("[data-csv]");
  if (csv)
    return busy(csv, async () => {
      const res = await api(`/events/${csv.dataset.csv}/attendees.csv`, { raw: true });
      download(await res.blob(), `guest-list-${csv.dataset.csv}.csv`);
      toast("Guest list downloaded (opens in Excel / Sheets).", "success");
    });
  const cancel = e.target.closest("[data-cancel-event]");
  if (cancel) {
    const ev = state.hostEvents.find((x) => x.id === Number(cancel.dataset.cancelEvent));
    if (!confirm(`Cancel “${ev?.title}”? Every ticket holder is refunded automatically. This can't be undone.`)) return;
    busy(cancel, async () => {
      const { refunded } = await api(`/events/${cancel.dataset.cancelEvent}/cancel`, { method: "POST" });
      toast(`Event cancelled. ${refunded.count} ticket(s) refunded (${pkr(refunded.amount)}).`, "success");
      state.staleEvents = true;
      state.meta = null;
      loadHostStats();
    });
  }
});

// manage dialog: guest updates + promo codes
let managing = null;
async function openManage(id, title) {
  managing = id;
  $("manageTitle").textContent = title;
  $("updatesList").innerHTML = $("promoList").innerHTML = '<p class="muted small">Loading…</p>';
  $("manageDialog").showModal();
  await Promise.all([loadManageUpdates(), loadPromos()]);
}
async function loadManageUpdates() {
  try {
    const { updates } = await api(`/events/${managing}/updates`);
    $("updatesList").innerHTML = updates.length
      ? updates.map((u) => `<div class="update"><time>${escapeHtml(fmtDate(u.createdAt))}</time><p>${escapeHtml(u.message)}</p></div>`).join("")
      : '<p class="muted small">No updates sent yet.</p>';
  } catch (err) {
    $("updatesList").innerHTML = `<p class="muted small">${escapeHtml(err.message)}</p>`;
  }
}
async function loadPromos() {
  try {
    const { promos } = await api(`/events/${managing}/promos`);
    $("promoList").innerHTML = promos.length
      ? promos
          .map(
            (p) => `<div class="promo-item"><span><code>${escapeHtml(p.code)}</code> &nbsp;${p.percentOff}% off</span>
              <span class="muted small">${p.used}${p.maxUses ? ` / ${p.maxUses}` : ""} used</span>
              <button class="btn btn-danger-ghost btn-sm" type="button" data-del-promo="${p.id}">Delete</button></div>`
          )
          .join("")
      : '<p class="muted small">No promo codes yet.</p>';
  } catch (err) {
    $("promoList").innerHTML = `<p class="muted small">${escapeHtml(err.message)}</p>`;
  }
}
$("updateForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("updateForm").querySelector("button"), async () => {
    const { reached } = await api(`/events/${managing}/updates`, { method: "POST", body: { message: $("updateMsg").value } });
    $("updateMsg").value = "";
    toast(`Update sent to ${reached} guest${reached === 1 ? "" : "s"}.`, "success");
    extrasFor = null;
    await loadManageUpdates();
    if (state.route.name === "event" && detail.ev?.id === managing) loadEventExtras(detail.ev);
  });
});
$("promoForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("promoForm").querySelector("button"), async () => {
    const { promo } = await api(`/events/${managing}/promos`, {
      method: "POST",
      body: { code: $("promoCode").value, percentOff: Number($("promoPct").value), maxUses: $("promoMax").value ? Number($("promoMax").value) : null },
    });
    $("promoCode").value = "";
    $("promoMax").value = "";
    toast(`Code ${promo.code} is live.`, "success");
    await loadPromos();
  });
});
$("promoList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-del-promo]");
  if (!b || !confirm("Delete this promo code?")) return;
  busy(b, async () => {
    await api(`/events/${managing}/promos/${b.dataset.delPromo}`, { method: "DELETE" });
    await loadPromos();
  });
});

// event form
$("fCategory").innerHTML = CATEGORIES.map((c) => `<option>${c}</option>`).join("");
const pad = (n) => String(n).padStart(2, "0");
const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const areaNames = (city) => (state.meta?.areas?.[city] ? Object.keys(state.meta.areas[city]) : AREAS[city]);
const areaCoords = (city, area) => {
  const list = state.meta?.areas?.[city] || {};
  const a = String(area || "").toLowerCase();
  for (const [name, c] of Object.entries(list)) if (a && (a.startsWith(name.toLowerCase()) || a.includes(name.toLowerCase()))) return c;
  return city === "Rawalpindi" ? [33.6007, 73.0679] : [33.6938, 73.0652];
};
let pickMarker = null;
function setFormPin(lat, lng, { manual = false, pan = true } = {}) {
  state.formPin = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  if (manual) state.formPinManual = true;
  const m = maps.pickMap;
  if (m) {
    if (!pickMarker || !m.layer.hasLayer(pickMarker)) {
      pickMarker = L.marker([lat, lng], { draggable: true, icon: pinIcon($("fCategory").value) }).addTo(m.layer);
      pickMarker.on("dragend", () => {
        const p = pickMarker.getLatLng();
        setFormPin(p.lat, p.lng, { manual: true, pan: false });
      });
    } else pickMarker.setLatLng([lat, lng]);
    if (pan) m.map.setView([lat, lng], Math.max(m.map.getZoom(), 14));
  }
  $("pinHint").textContent = state.formPinManual ? "Exact pin set. Drag it to adjust." : "Approximate pin from the area — tap the map or drag the pin to the exact spot.";
}
async function initPickMap() {
  try {
    const m = await getMap("pickMap", state.formPin ? [state.formPin.lat, state.formPin.lng] : TWIN, 14);
    m.layer.clearLayers();
    pickMarker = null;
    if (!m.clickBound) {
      m.map.on("click", (e) => setFormPin(e.latlng.lat, e.latlng.lng, { manual: true, pan: false }));
      m.clickBound = true;
    }
    if (state.formPin) setFormPin(state.formPin.lat, state.formPin.lng);
  } catch (err) {
    $("pinHint").textContent = err.message;
  }
}
function autoPin() {
  if (state.formPinManual) return;
  const uni = (state.meta?.universities || []).find((u) => String(u.id) === $("fUniversity").value);
  const c = uni && uni.lat != null ? [uni.lat, uni.lng] : areaCoords(state.formCity, $("fArea").value);
  setFormPin(c[0], c[1]);
}
$("fArea").addEventListener("change", autoPin);
$("fUniversity").addEventListener("change", () => {
  const uni = (state.meta?.universities || []).find((u) => String(u.id) === $("fUniversity").value);
  if (uni) {
    setFormCity(uni.city, { keepPin: true });
    if (!$("fArea").value) $("fArea").value = uni.area;
    state.formPinManual = false;
  }
  autoPin();
  renderPreview();
});
$("useMyLoc").addEventListener("click", () =>
  busy($("useMyLoc"), async () => {
    const p = await locate();
    if (!(p.lat >= 33.3 && p.lat <= 34 && p.lng >= 72.6 && p.lng <= 73.6)) throw new Error("You seem to be outside Islamabad / Rawalpindi — tap the map to place the pin instead.");
    setFormPin(p.lat, p.lng, { manual: true });
  })
);

function setFormCity(city, { keepPin = false } = {}) {
  const changed = state.formCity !== city;
  state.formCity = city;
  document.querySelectorAll("#fCity [data-city]").forEach((b) => {
    b.classList.toggle("active", b.dataset.city === city);
    b.setAttribute("aria-checked", b.dataset.city === city);
  });
  $("areaList").innerHTML = areaNames(city).map((a) => `<option value="${escapeHtml(a)}">`).join("");
  if (changed && !keepPin && maps.pickMap) autoPin();
  renderPreview();
}
$("fCity").addEventListener("click", (e) => {
  const b = e.target.closest("[data-city]");
  if (b) setFormCity(b.dataset.city);
});

async function openEventForm(id) {
  state.editing = id || null;
  $("eventFormTitle").textContent = id ? "Edit event" : "New event";
  $("eventSubmit").textContent = id ? "Save changes" : "Publish event";
  let ev = null;
  if (id) {
    ev = state.hostEvents.find((x) => x.id === id);
    if (!ev || !("lat" in ev)) {
      try {
        ev = (await api(`/events/${id}`)).event;
      } catch (err) {
        toast(err.message, "error");
        location.hash = "#/host";
        return;
      }
    }
  }
  const start = new Date(Date.now() + 7 * 864e5);
  start.setHours(19, 0, 0, 0);
  $("fTitle").value = ev?.title || "";
  $("fCategory").value = ev?.category || "Music";
  $("fArea").value = ev?.area || "";
  $("fVenue").value = ev?.venue || "";
  $("fStart").value = ev ? toLocalInput(ev.startsAt) : toLocalInput(start);
  $("fEnd").value = ev ? toLocalInput(ev.endsAt) : "";
  $("fType").value = ev?.type || "General";
  $("fPrice").value = ev ? ev.price : 1000;
  $("fLimit").value = ev ? ev.limit : 100;
  $("fDesc").value = ev?.description || "";
  $("fImage").value = ev?.imageUrl || ev?.image_url || "";
  await ensureMeta();
  const unis = state.meta?.universities || [];
  $("fUniversity").innerHTML =
    '<option value="">No — not a campus event</option>' +
    ["Islamabad", "Rawalpindi"]
      .map((c) => `<optgroup label="${c}">${unis.filter((u) => u.city === c).map((u) => `<option value="${u.id}">${escapeHtml(u.short)} — ${escapeHtml(u.name)}</option>`).join("")}</optgroup>`)
      .join("");
  $("fUniversity").value = ev?.universityId || ev?.university_id || "";
  state.formCity = null;
  setFormCity(ev?.city || state.city || "Islamabad", { keepPin: true });
  state.formPin = ev && ev.lat != null ? { lat: ev.lat, lng: ev.lng } : null;
  state.formPinManual = !!state.formPin;
  if (!state.formPin) {
    const c = areaCoords(state.formCity, $("fArea").value);
    state.formPin = { lat: c[0], lng: c[1] };
  }
  await initPickMap();
  if (!id) $("fTitle").focus();
}

function formBody() {
  const iso = (v) => {
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
  };
  return {
    title: $("fTitle").value.trim(),
    category: $("fCategory").value,
    city: state.formCity,
    area: $("fArea").value.trim(),
    venue: $("fVenue").value.trim(),
    startsAt: iso($("fStart").value),
    endsAt: iso($("fEnd").value),
    type: $("fType").value.trim() || "General",
    price: Math.round(Number($("fPrice").value) || 0),
    limit: Math.round(Number($("fLimit").value) || 0),
    description: $("fDesc").value.trim(),
    imageUrl: $("fImage").value.trim(),
    universityId: $("fUniversity").value ? Number($("fUniversity").value) : null,
    lat: state.formPin ? state.formPin.lat : null,
    lng: state.formPin ? state.formPin.lng : null,
  };
}

function renderPreview() {
  const b = formBody();
  const seats = Math.max(1, b.limit);
  const uni = (state.meta?.universities || []).find((u) => u.id === b.universityId);
  $("eventPreview").innerHTML = eventCard({ id: 0, universityShort: uni?.short, imageUrl: b.imageUrl, title: b.title || "Your event name", category: b.category, city: b.city, area: b.area, venue: b.venue || "Venue", startsAt: b.startsAt, price: b.price, limit: seats, sold: 0, seatsLeft: seats });
}
$("eventForm").addEventListener("input", renderPreview);
$("eventForm").addEventListener("change", renderPreview);

$("eventForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("eventSubmit"), async () => {
    const body = formBody();
    if (!body.title) throw new Error("Give your event a name.");
    if (!body.venue) throw new Error("Add the venue.");
    if (!body.startsAt) throw new Error("Choose when it starts.");
    if (state.editing) {
      await api(`/events/${state.editing}`, { method: "PATCH", body });
      toast("Changes saved.", "success");
      state.staleEvents = true;
      location.hash = `#/event/${state.editing}`;
    } else {
      const { id } = await api("/events", { method: "POST", body });
      toast("Your event is live!", "success");
      state.staleEvents = true;
      state.meta = null;
      location.hash = `#/event/${id}`;
    }
  });
});

// gate scanner
async function verifyToken(raw) {
  const box = $("scanResult");
  if (!raw) return toast("Scan or paste a ticket code first.", "error");
  try {
    const result = await api("/scan", { method: "POST", body: { token: raw } });
    box.textContent = result.reason.replace(/^(VALID|REJECTED): /, (_m, w) => (w === "VALID" ? "✓ " : "✕ "));
    box.className = `scan-result ${result.ok ? "scan-ok" : "scan-bad"}`;
    if (navigator.vibrate) navigator.vibrate(result.ok ? 80 : [60, 60, 60]);
    const li = document.createElement("li");
    li.innerHTML = `<span class="dot" style="background:var(--${result.ok ? "success" : "danger"})"></span><span><strong>${escapeHtml(fmtTime(new Date().toISOString()))}</strong> · ${escapeHtml(result.reason)}</span>`;
    $("scanLog").prepend(li);
    while ($("scanLog").children.length > 8) $("scanLog").lastChild.remove();
    $("scannerInput").value = "";
    loadHostStats();
  } catch (err) {
    box.textContent = err.message;
    box.className = "scan-result scan-bad";
  }
}
$("verifyScanBtn").addEventListener("click", () => busy($("verifyScanBtn"), () => verifyToken($("scannerInput").value.trim())));
$("scannerInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("verifyScanBtn").click();
});
let lastCameraToken = "";
async function startCamera() {
  if (!window.Html5Qrcode) return toast("Camera scanner failed to load.", "error");
  $("cameraReader").classList.remove("hidden");
  state.scanner = new Html5Qrcode("cameraReader");
  try {
    await state.scanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, (text) => {
      if (text === lastCameraToken) return;
      lastCameraToken = text;
      verifyToken(text);
    });
    $("cameraBtn").textContent = "Stop camera";
  } catch (err) {
    toast(`Camera unavailable: ${err.message || err}`, "error");
    stopCamera();
  }
}
function stopCamera() {
  if (state.scanner) {
    const s = state.scanner;
    state.scanner = null;
    s.stop().catch(() => {}).finally(() => s.clear());
  }
  lastCameraToken = "";
  $("cameraReader").classList.add("hidden");
  $("cameraBtn").textContent = "Use camera";
}
$("cameraBtn").addEventListener("click", () => (state.scanner ? stopCamera() : startCamera()));

// ---------- admin ----------
async function loadAdmin() {
  try {
    const { counts, logs } = await api("/admin/overview");
    $("admUsers").textContent = counts.users;
    $("admEvents").textContent = counts.events;
    $("admTickets").textContent = counts.tickets;
    $("admFraud").textContent = counts.fraudAttempts;
    $("pendingBadge").textContent = counts.pendingOrganisers ? `${counts.pendingOrganisers} waiting for approval` : "";
    $("pendingBadge").classList.toggle("hidden", !counts.pendingOrganisers);
    $("adminLogsList").innerHTML = logs.length
      ? logs.map((l) => `<div class="log-item"><span class="muted small">${escapeHtml(fmtDate(l.createdAt))}</span><br>${escapeHtml(l.message)}</div>`).join("")
      : '<p class="muted">No blocked scans. All quiet.</p>';
  } catch (err) {
    toast(err.message, "error");
  }
}
let userSearchTimer;
$("userSearch").addEventListener("input", () => {
  clearTimeout(userSearchTimer);
  userSearchTimer = setTimeout(loadUsers, 250);
});
const ROLE_LABEL = { attendee: "Attendee", organiser: "Announcer", admin: "Admin" };
async function loadUsers() {
  try {
    await ensureMeta();
    const { users } = await api(`/admin/users?q=${encodeURIComponent($("userSearch").value.trim())}`);
    $("usersTable").innerHTML = users.length
      ? users
          .map((u) => {
            const self = u.id === state.user.id;
            const options = Object.entries(ROLE_LABEL).map(([r, l]) => `<option value="${r}" ${r === u.role ? "selected" : ""}>${l}</option>`).join("");
            return `<tr>
              <td><strong>${escapeHtml(u.name)}</strong><br><span class="muted small">${escapeHtml(u.email)}</span>
                ${u.organiserRequested ? '<br><span class="chip chip-warn">Wants to announce events</span>' : ""}
                ${u.locked ? '<br><span class="chip chip-danger">Locked — too many wrong passwords</span>' : ""}</td>
              <td>${u.tickets}</td>
              <td><select data-user="${u.id}" aria-label="Role for ${escapeHtml(u.name)}" ${self ? "disabled title='You cannot change your own role'" : ""}>${options}</select></td>
              <td><select data-uni-user="${u.id}" aria-label="University represented by ${escapeHtml(u.name)}"><option value="">—</option>${(state.meta?.universities || []).map((x) => `<option value="${x.id}" ${x.id === u.universityId ? "selected" : ""}>${escapeHtml(x.short)}</option>`).join("")}</select></td>
              <td><div class="row-actions">
                ${u.organiserRequested ? `<button class="btn btn-primary btn-sm" type="button" data-approve="${u.id}">Approve</button>` : ""}
                ${u.locked ? `<button class="btn btn-secondary btn-sm" type="button" data-unlock="${u.id}">Unlock</button>` : ""}
                ${self ? "" : `<button class="btn btn-ghost btn-sm" type="button" data-reset="${u.id}" data-name="${escapeHtml(u.name)}">Reset password</button>`}
              </div></td></tr>`;
          })
          .join("")
      : '<tr><td colspan="5" class="muted">No people found.</td></tr>';
  } catch (err) {
    toast(err.message, "error");
  }
}
async function setRole(userId, role) {
  const { user } = await api(`/admin/users/${userId}`, { method: "PATCH", body: { role } });
  toast(`${user.name} is now: ${ROLE_LABEL[user.role]}.`, "success");
  await Promise.all([loadUsers(), loadAdmin()]);
}
$("usersTable").addEventListener("change", (e) => {
  const uniSel = e.target.closest("[data-uni-user]");
  if (uniSel) {
    api(`/admin/users/${uniSel.dataset.uniUser}`, { method: "PATCH", body: { universityId: uniSel.value ? Number(uniSel.value) : null } })
      .then(({ user }) => {
        const uni = (state.meta?.universities || []).find((x) => x.id === user.universityId);
        toast(uni ? `${user.name} now answers messages for ${uni.short}.` : `${user.name} no longer represents a university.`, "success");
        state.meta = null;
      })
      .catch((err) => {
        toast(err.message, "error");
        loadUsers();
      });
    return;
  }
  const sel = e.target.closest("[data-user]");
  if (!sel) return;
  if (sel.value === "admin" && !confirm("Give this person full admin access?")) return loadUsers();
  setRole(sel.dataset.user, sel.value).catch((err) => {
    toast(err.message, "error");
    loadUsers();
  });
});
$("usersTable").addEventListener("click", (e) => {
  const approve = e.target.closest("[data-approve]");
  if (approve) return busy(approve, () => setRole(approve.dataset.approve, "organiser"));
  const unlock = e.target.closest("[data-unlock]");
  if (unlock)
    return busy(unlock, async () => {
      const { user } = await api(`/admin/users/${unlock.dataset.unlock}/unlock`, { method: "POST" });
      toast(`${user.name} can sign in again.`, "success");
      await loadUsers();
    });
  const reset = e.target.closest("[data-reset]");
  if (reset) {
    const pw = prompt(`New password for ${reset.dataset.name} (at least 8 characters). Tell them the new password yourself.`);
    if (pw === null) return;
    busy(reset, async () => {
      const { user } = await api(`/admin/users/${reset.dataset.reset}/reset-password`, { method: "POST", body: { newPassword: pw } });
      toast(`Password for ${user.name} changed and account unlocked.`, "success");
      await loadUsers();
    });
  }
});

// ---------- notifications ----------
async function loadNotifications() {
  if (!state.user || !navigator.onLine) return;
  try {
    const data = await api("/notifications");
    const fresh = data.notifications.filter((n) => !n.read && !notifs.some((o) => o.id === n.id));
    if (notifs.length && fresh.length) toast(fresh[0].title);
    notifs = data.notifications;
    document.querySelectorAll(".msg-badge").forEach((b) => {
      b.textContent = data.unreadMessages > 9 ? "9+" : data.unreadMessages;
      b.classList.toggle("hidden", !data.unreadMessages);
    });
    if (state.route.name === "messages" && data.unreadMessages !== state.lastUnreadMessages) loadConversations();
    state.lastUnreadMessages = data.unreadMessages;
    $("notifCount").textContent = data.unread > 9 ? "9+" : data.unread;
    $("notifCount").classList.toggle("hidden", !data.unread);
    renderNotifs();
    if (fresh.some((n) => n.kind === "waitlist" || n.kind === "transfer" || n.kind === "cancelled")) {
      loadWaitlist();
      if (state.route.name === "tickets") loadTickets();
    }
  } catch {}
}
function renderNotifs() {
  $("notifList").innerHTML = notifs.length
    ? notifs
        .map(
          (n) => `<a class="notif ${n.read ? "" : "unread"}" href="${escapeHtml(n.link && n.link.startsWith("#/") ? n.link : "#/")}">
            <span class="n-dot"></span><span><strong>${escapeHtml(n.title)}</strong>${n.body ? `<p>${escapeHtml(n.body)}</p>` : ""}<time>${escapeHtml(fmtDate(n.createdAt))}</time></span></a>`
        )
        .join("")
    : '<div class="notif-empty">You\'re all caught up. Updates about your tickets and waitlists appear here.</div>';
}
function toggleNotifs(open) {
  const panel = $("notifPanel");
  const show = open ?? panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !show);
  $("notifBtn").setAttribute("aria-expanded", show);
  if (show && notifs.some((n) => !n.read)) {
    api("/notifications/read", { method: "POST" }).catch(() => {});
    $("notifCount").classList.add("hidden");
    setTimeout(() => {
      notifs = notifs.map((n) => ({ ...n, read: true }));
      renderNotifs();
    }, 1500);
  }
}
$("notifBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  toggleNotifs();
});
$("notifReadBtn").addEventListener("click", () => toggleNotifs(true));
document.addEventListener("click", (e) => {
  if (!$("notifPanel").classList.contains("hidden") && !e.target.closest(".notif-wrap")) toggleNotifs(false);
  if (e.target.closest(".notif")) toggleNotifs(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("notifPanel").classList.contains("hidden")) toggleNotifs(false);
});
setInterval(() => !document.hidden && loadNotifications(), 30000);
document.addEventListener("visibilitychange", () => !document.hidden && loadNotifications());

// ---------- campus (university events) ----------
async function showCampus(id) {
  const box = $("campusDetail");
  document.title = "Campus events · PulsePass";
  if (!box.innerHTML) box.innerHTML = '<div class="skeleton" style="height:200px"></div>';
  const meta = await ensureMeta();
  const unis = (meta.universities || []).filter((u) => !state.city || u.city === state.city || u.id === id);
  if (!id) {
    box.innerHTML = `
      <div class="hero" style="padding-top:8px">
        <p class="eyebrow">Universities · Islamabad &amp; Rawalpindi</p>
        <h1>Campus events</h1>
        <p class="lead">Fests, expos, debates, job fairs and concerts at the twin cities' universities — open to students and the public.</p>
      </div>
      <div class="campus-layout">
        <div class="uni-grid" style="margin:0">${unis
          .map(
            (u) => `<a class="uni-card" href="#/campus/${u.id}"><div class="uni-badge ${u.short.length > 5 ? "long" : ""}">${escapeHtml(u.short)}</div><div><strong>${escapeHtml(u.name)}</strong>
            <span class="small">${escapeHtml(u.area ? `${u.area}, ${u.city}` : u.city)}</span><br>
            <span class="small">${u.upcoming ? `<b class="away">${u.upcoming} upcoming</b>` : "No events yet"}</span>${u.verified ? ' · <span class="verified">✓ Verified</span>' : ""}</div></a>`
          )
          .join("")}</div>
        <div><div id="campusMap" class="map"></div><p class="muted small" style="margin-top:6px">Universities on the map. Tap a pin to open its events.</p></div>
      </div>
      <div class="section-head"><h2>Upcoming on campus</h2></div>
      <div id="campusEvents" class="event-grid"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>`;
    try {
      const m = await getMap("campusMap", TWIN, 11);
      m.layer.clearLayers();
      const pts = [];
      for (const u of unis) {
        if (u.lat == null) continue;
        pts.push([u.lat, u.lng]);
        L.marker([u.lat, u.lng], { icon: pinIcon("Education", true), title: u.name })
          .bindPopup(`<a class="pop-title" href="#/campus/${u.id}">${escapeHtml(u.name)}</a>${u.upcoming} upcoming event${u.upcoming === 1 ? "" : "s"}`)
          .addTo(m.layer);
      }
      if (pts.length) m.map.fitBounds(pts, { padding: [30, 30] });
    } catch (err) {
      $("campusMap").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
    const p = new URLSearchParams({ campus: 1, limit: 24 });
    if (state.city) p.set("city", state.city);
    try {
      const { events } = await api(`/events?${p}`);
      $("campusEvents").innerHTML = events.length ? events.map(eventCard).join("") : '<div class="card empty-state" style="grid-column:1/-1"><p>No campus events announced yet.</p><a class="btn btn-primary" href="#/host/new">Announce a campus event</a></div>';
    } catch (err) {
      $("campusEvents").innerHTML = `<div class="card empty-state" style="grid-column:1/-1">${escapeHtml(err.message)}</div>`;
    }
    return;
  }
  const u = (meta.universities || []).find((x) => x.id === id);
  if (!u) {
    box.innerHTML = `<a class="back-link" href="#/campus">${svg(ICON.back)} All universities</a><div class="card empty-state"><h2>University not found</h2></div>`;
    return;
  }
  document.title = `${u.short} events · PulsePass`;
  box.innerHTML = `
    <a class="back-link" href="#/campus">${svg(ICON.back)} All universities</a>
    <div class="org-head"><div class="org-avatar" style="font-size:1rem">${escapeHtml(u.short)}</div>
      <div><p class="eyebrow">University${u.verified ? ' · <span class="verified">✓ Verified on PulsePass</span>' : ""}</p><h1 style="margin:0 0 6px">${escapeHtml(u.name)}</h1>
        <div class="org-stats"><span><strong>${u.upcoming}</strong>upcoming events</span><span><strong>${escapeHtml(u.area || "—")}</strong>${escapeHtml(u.city)}</span></div></div>
      <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
        ${isHost() && state.user.universityId !== u.id ? `<button class="btn btn-primary btn-sm" type="button" data-msg-uni="${u.id}">Message this university</button>` : ""}
        ${u.lat != null ? `<a class="btn btn-ghost btn-sm" href="${directionsUrl(u.lat, u.lng)}" target="_blank" rel="noopener">Directions</a>` : ""}
      </div>
    </div>
    <div class="campus-layout">
      <div id="uniEvents" class="event-grid"><div class="skeleton"></div><div class="skeleton"></div></div>
      <div><div id="uniMap" class="map"></div><p class="muted small" style="margin-top:6px">Location is approximate — each event shows its exact spot.</p></div>
    </div>`;
  box.querySelector("[data-msg-uni]")?.addEventListener("click", () => openCompose({ mode: "uni", uniId: u.id }));
  if (u.lat != null) {
    getMap("uniMap", [u.lat, u.lng], 15)
      .then((m) => {
        m.layer.clearLayers();
        m.map.setView([u.lat, u.lng], 15);
        L.marker([u.lat, u.lng], { icon: pinIcon("Education", true), title: u.name }).addTo(m.layer);
      })
      .catch((err) => ($("uniMap").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`));
  }
  try {
    const { events } = await api(`/events?university=${u.id}&limit=48`);
    $("uniEvents").innerHTML = events.length
      ? events.map(eventCard).join("")
      : `<div class="card empty-state" style="grid-column:1/-1"><p>No upcoming events at ${escapeHtml(u.short)} yet.</p>${isHost() ? '<a class="btn btn-primary" href="#/host/new">Announce one</a>' : ""}</div>`;
  } catch (err) {
    $("uniEvents").innerHTML = `<div class="card empty-state">${escapeHtml(err.message)}</div>`;
  }
}

// ---------- messages ----------
const thread = { id: null, lastId: 0, uni: false };
function showMessages(id) {
  document.title = "Messages · PulsePass";
  $("newMsgBtn").classList.toggle("hidden", !isHost());
  loadConversations();
  document.querySelector(".inbox").classList.toggle("open", !!id);
  if (id) openThread(id);
  else {
    thread.id = null;
    ["threadHead", "threadMsgs", "threadForm"].forEach((x) => $(x).classList.add("hidden"));
    $("threadEmpty").classList.remove("hidden");
  }
}
const shortWhen = (iso) => {
  const d = new Date(iso);
  return Date.now() - d.getTime() < 864e5 ? fmtTime(iso) : fmt(iso, { day: "numeric", month: "short" });
};
async function loadConversations() {
  try {
    const { conversations } = await api("/conversations");
    $("convList").innerHTML = conversations.length
      ? conversations
          .map(
            (c) => `<button type="button" class="conv ${c.unread ? "unread" : ""} ${c.id === thread.id ? "active" : ""}" data-conv="${c.id}">
              <div class="c-top"><strong>${escapeHtml(c.withName || "Conversation")}</strong><time>${escapeHtml(shortWhen(c.lastMessageAt))}</time></div>
              <div class="c-sub">${escapeHtml(c.subject || "")}</div>
              <div class="c-last">${escapeHtml(c.lastMessage || "")}</div></button>`
          )
          .join("")
      : `<div class="conv-empty">No messages yet.<br>Open any event and tap <b>Ask the announcer</b>${isHost() ? ", or message a university" : ""}.</div>`;
  } catch (err) {
    $("convList").innerHTML = `<div class="conv-empty">${escapeHtml(err.message)}</div>`;
  }
}
$("convList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-conv]");
  if (b) location.hash = `#/messages/${b.dataset.conv}`;
});
function bubbleHtml(m, prev) {
  const day = fmt(m.createdAt, { weekday: "short", day: "numeric", month: "short" });
  const sep = !prev || fmt(prev.createdAt, { weekday: "short", day: "numeric", month: "short" }) !== day ? `<div class="day-sep">${escapeHtml(day)}</div>` : "";
  const from = !m.mine && thread.uni ? `<span class="b-from">${escapeHtml(m.senderName || "")}${m.fromUniversity ? " · university" : ""}</span>` : "";
  return `${sep}<div class="bubble ${m.mine ? "mine" : ""}" data-mid="${m.id}">${from}${escapeHtml(m.body)}<span class="b-meta">${escapeHtml(fmtTime(m.createdAt))}</span></div>`;
}
async function openThread(id, { poll = false } = {}) {
  try {
    const data = await api(`/conversations/${id}${poll && thread.id === id ? `?after=${thread.lastId}` : ""}`);
    if (state.route.name !== "messages" || Number(state.route.params[0]) !== id) return;
    const c = data.conversation;
    const box = $("threadMsgs");
    if (!poll || thread.id !== id) {
      thread.id = id;
      thread.uni = !!c.universityShort;
      thread.msgs = [];
      $("threadEmpty").classList.add("hidden");
      ["threadHead", "threadMsgs", "threadForm"].forEach((x) => $(x).classList.remove("hidden"));
      $("threadHead").innerHTML = `<a class="icon-btn back" href="#/messages" aria-label="Back to conversations">${svg(ICON.back)}</a>
        <div><strong>${escapeHtml(c.withName || "")}</strong><span class="small">${c.eventId ? `About <a href="#/event/${c.eventId}">${escapeHtml(c.eventTitle || c.subject)}</a>` : escapeHtml(c.subject || "")}${c.universityShort ? ` · ${escapeHtml(c.universityShort)}` : ""}</span></div>`;
      box.innerHTML = "";
      document.querySelectorAll("#convList .conv").forEach((b) => b.classList.toggle("active", Number(b.dataset.conv) === id));
      document.querySelector(`#convList [data-conv="${id}"]`)?.classList.remove("unread");
      loadNotifications();
    }
    const fresh = data.messages.filter((m) => !thread.msgs.some((x) => x.id === m.id));
    if (fresh.length) {
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      box.insertAdjacentHTML("beforeend", fresh.map((m, i) => bubbleHtml(m, i ? fresh[i - 1] : thread.msgs[thread.msgs.length - 1])).join(""));
      thread.msgs.push(...fresh);
      thread.lastId = thread.msgs[thread.msgs.length - 1].id;
      if (!poll || nearBottom || fresh.some((m) => m.mine)) box.scrollTop = box.scrollHeight;
      if (poll && fresh.some((m) => !m.mine)) loadConversations();
    }
    if (!poll) $("threadInput").focus({ preventScroll: true });
  } catch (err) {
    if (!poll) {
      toast(err.message, "error");
      location.hash = "#/messages";
    }
  }
}
$("threadForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("threadInput").value.trim();
  if (!text || !thread.id) return;
  busy($("threadForm").querySelector("button"), async () => {
    const { message } = await api(`/conversations/${thread.id}/messages`, { method: "POST", body: { message: text } });
    $("threadInput").value = "";
    $("threadInput").style.height = "";
    if (!thread.msgs.some((x) => x.id === message.id)) {
      $("threadMsgs").insertAdjacentHTML("beforeend", bubbleHtml(message, thread.msgs[thread.msgs.length - 1]));
      thread.msgs.push(message);
      thread.lastId = message.id;
    }
    $("threadMsgs").scrollTop = $("threadMsgs").scrollHeight;
    loadConversations();
  });
});
$("threadInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !matchMedia("(max-width: 760px)").matches) {
    e.preventDefault();
    $("threadForm").requestSubmit();
  }
});
$("threadInput").addEventListener("input", () => {
  const t = $("threadInput");
  t.style.height = "";
  t.style.height = `${Math.min(140, t.scrollHeight)}px`;
});
// Live-ish chat: check for new messages every 4 s while a conversation is open.
setInterval(() => {
  if (document.hidden || state.route.name !== "messages" || !thread.id || !navigator.onLine) return;
  openThread(thread.id, { poll: true });
}, 4000);
$("newMsgBtn").addEventListener("click", () => openCompose({ mode: "uni" }));

let compose = null;
async function openCompose(opts) {
  compose = opts;
  $("composeMsg").value = "";
  $("composeUniField").classList.toggle("hidden", opts.mode !== "uni");
  $("composeEventField").classList.toggle("hidden", opts.mode !== "uni");
  if (opts.mode === "event") {
    $("composeTitle").textContent = "Ask the announcer";
    $("composeTo").innerHTML = `To <strong>${escapeHtml(opts.ev.organiserName || "the announcer")}</strong> about <strong>${escapeHtml(opts.ev.title)}</strong>. They'll reply in your Messages.`;
    $("composeMsg").placeholder = "e.g. Is there parking? Can I bring a child? Are tickets available at the door?";
  } else {
    const meta = await ensureMeta();
    $("composeTitle").textContent = "Message a university";
    $("composeTo").textContent = "Talk with a university about hosting or promoting your event. Their verified team replies in Messages.";
    $("composeMsg").placeholder = "e.g. We'd like to hold a music night in your auditorium on 20 January. Is it available?";
    $("composeUni").innerHTML = (meta.universities || [])
      .filter((u) => u.id !== state.user?.universityId)
      .map((u) => `<option value="${u.id}">${escapeHtml(u.short)} — ${escapeHtml(u.name)}${u.verified ? " ✓" : ""}</option>`)
      .join("");
    if (opts.uniId) $("composeUni").value = opts.uniId;
    $("composeEvent").innerHTML = '<option value="">General enquiry</option>';
    try {
      const { events } = await api("/stats/organiser");
      $("composeEvent").innerHTML += events.filter((e) => e.status === "active").map((e) => `<option value="${e.id}">${escapeHtml(e.title)}</option>`).join("");
    } catch {}
  }
  $("composeDialog").showModal();
  setTimeout(() => $("composeMsg").focus(), 30);
}
$("composeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("composeForm").querySelector("button[type=submit]"), async () => {
    const message = $("composeMsg").value.trim();
    if (!message) throw new Error("Write a message first.");
    const body = compose.mode === "event" ? { eventId: compose.ev.id, message } : { universityId: Number($("composeUni").value), eventId: $("composeEvent").value ? Number($("composeEvent").value) : null, message };
    const { conversation } = await api("/conversations", { method: "POST", body });
    $("composeDialog").close();
    toast("Message sent.", "success");
    location.hash = `#/messages/${conversation.id}`;
  });
});

// Press "/" anywhere to search events.
document.addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || /input|textarea|select/i.test(document.activeElement?.tagName || "") || document.querySelector("dialog[open]")) return;
  e.preventDefault();
  if (state.route.name !== "explore") location.hash = "#/";
  setTimeout(() => $("searchInput").focus(), 50);
});

// ---------- account ----------
function renderAccount() {
  const u = state.user;
  document.title = "Account · PulsePass";
  const repOf = (state.meta?.universities || []).find((x) => x.id === u.universityId);
  $("accountSub").textContent = `Signed in as ${u.email} · ${ROLE_LABEL[u.role] || u.role}${repOf ? ` · Represents ${repOf.short} (messages to ${repOf.short} come to you)` : u.universityId ? " · University representative" : ""}`;
  $("userNameInput").value = u.name;
  $("userEmail").value = u.email;
  $("organiserRequestBox").classList.toggle("hidden", u.role !== "attendee");
  $("requestOrganiserBtn").disabled = !!u.organiserRequested;
  $("requestOrganiserBtn").textContent = u.organiserRequested ? "Request sent — waiting for admin" : "Become an announcer";
  $("organiserNotice").classList.toggle("hidden", !(u.role === "attendee" && u.organiserRequested));
  $("organiserNotice").textContent = "Your request to announce events is waiting for the admin's approval.";
}
$("profileForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("profileForm").querySelector("button"), async () => {
    const data = await api("/auth/me", { method: "PATCH", body: { name: $("userNameInput").value } });
    setSession(data);
    renderAccount();
    toast("Profile saved.", "success");
  });
});
$("passwordForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("passwordForm").querySelector("button[type=submit]"), async () => {
    if ($("newPassword").value !== $("newPassword2").value) throw new Error("The two new passwords don't match.");
    await api("/auth/password", { method: "POST", body: { currentPassword: $("currentPassword").value, newPassword: $("newPassword").value } });
    $("passwordForm").reset();
    toast("Password updated.", "success");
  });
});

// ---------- setup check, PWA, offline ----------
async function checkSetup() {
  const banner = $("setupBanner");
  if (!navigator.onLine) return;
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (!data) throw new Error(`The server answered with status ${res.status} instead of the app's API.`);
    if (data.ok) return banner.classList.add("hidden");
    banner.innerHTML = `<strong>Server setup problem — sign-in won't work yet.</strong><br>${escapeHtml(data.problem)}.<br><strong>How to fix:</strong> ${escapeHtml(data.fix)}`;
  } catch (err) {
    banner.innerHTML = `<strong>Can't reach the PulsePass server.</strong> ${escapeHtml(err.message)}`;
  }
  banner.classList.remove("hidden");
}

if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("installBtn").classList.remove("hidden");
});
$("installBtn").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => {});
  installPrompt = null;
  $("installBtn").classList.add("hidden");
});
window.addEventListener("appinstalled", () => toast("PulsePass installed — open it from your home screen.", "success"));
window.addEventListener("online", () => {
  $("offlinePill").classList.add("hidden");
  toast("Back online.", "success");
  render(true);
});
window.addEventListener("offline", () => {
  $("offlinePill").classList.remove("hidden");
  toast("You're offline — saved tickets and QR codes still work.");
});
$("offlinePill").classList.toggle("hidden", navigator.onLine);

setInterval(() => {
  if (document.hidden || !navigator.onLine) return;
  if (state.route.name === "host" && isHost() && state.route.params[0] !== "new" && state.route.params[0] !== "edit") loadHostStats();
  if (state.route.name === "admin") loadAdmin();
  if (state.user && state.waitlist.length) loadWaitlist();
}, 15000);

// ---------- start ----------
(async function init() {
  renderHeader();
  render();
  checkSetup();
  if (state.token && navigator.onLine) {
    try {
      const { user } = await api("/auth/me");
      const roleChanged = user.role !== state.user?.role;
      setSession({ user });
      loadWaitlist();
      loadNotifications();
      if (roleChanged) render(true);
    } catch {}
  }
})();
