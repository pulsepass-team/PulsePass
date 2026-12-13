// PulsePass frontend — talks to the Express API under /api.
const $ = (id) => document.getElementById(id);

const state = {
  waitlist: [],
  qrKey: null, // { ticketId, keyBytes, offset, slotSeconds } for offline codes
  qrSlot: null,
  token: localStorage.getItem("pp_token"),
  user: null,
  events: [],
  tickets: [],
  selectedEventId: null,
  liveQrToken: "",
  qrExpiresAt: 0,
  qrSlotSeconds: 30,
  view: null,
  scanner: null,
};

// ---------- Helpers ----------
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pkr = (n) => `PKR ${Number(n || 0).toLocaleString()}`;
const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Date TBA";

function toast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = message;
  const host = $("toastHost");
  while (host.children.length >= 3) host.firstChild.remove();
  host.appendChild(el);
  setTimeout(() => el.classList.add("leaving"), 3200);
  setTimeout(() => el.remove(), 3600);
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) {
    logout();
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Disables a button while an async action runs.
async function busy(button, fn) {
  if (button.disabled) return;
  const label = button.textContent;
  button.disabled = true;
  button.classList.add("loading");
  try {
    return await fn();
  } catch (err) {
    toast(err.message, "error");
  } finally {
    button.disabled = false;
    button.classList.remove("loading");
    button.textContent = label;
  }
}

// ---------- Password fields: show/hide + Caps Lock warning ----------
// Phones auto-capitalise and autocorrect, and Caps Lock is easy to miss: both make a correct
// password look "wrong". Every password box gets an eye button and a Caps Lock hint.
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
  caps.textContent = "⚠ Caps Lock is on — passwords are case-sensitive.";
  wrap.after(caps);
  const check = (e) => {
    if (e.getModifierState) caps.classList.toggle("hidden", !e.getModifierState("CapsLock"));
  };
  input.addEventListener("keydown", check);
  input.addEventListener("keyup", check);
  input.addEventListener("blur", () => caps.classList.add("hidden"));
});

// ---------- Auth ----------
let authMode = "login";

document.querySelectorAll(".tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    authMode = tab.dataset.tab;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    $("nameField").classList.toggle("hidden", authMode !== "register");
    $("roleField").classList.toggle("hidden", authMode !== "register");
    $("authSubmit").textContent = authMode === "register" ? "Create account" : "Log in";
    $("authPassword").autocomplete = authMode === "register" ? "new-password" : "current-password";
  })
);

$("authForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("authSubmit"), async () => {
    const body = { email: $("authEmail").value.trim().toLowerCase(), password: $("authPassword").value };
    if (authMode === "register") Object.assign(body, { name: $("authName").value, role: $("authRole").value });
    const data = await api(`/auth/${authMode}`, { method: "POST", body });
    setSession(data);
    $("authPassword").value = "";
    $("authPassword").type = "password";
    toast(
      authMode === "register"
        ? data.user.organiserRequested
          ? "Account created! Your organiser request was sent to the admin."
          : "Account created — welcome!"
        : `Welcome back, ${data.user.name}!`,
      "success"
    );
    await startApp();
  });
});

function setSession({ token, user }) {
  state.token = token;
  state.user = user;
  localStorage.setItem("pp_token", token);
  localStorage.setItem("pp_user", JSON.stringify(user));
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem("pp_token");
  localStorage.removeItem("pp_user");
  stopCamera();
  $("appView").classList.add("hidden");
  $("logoutBtn").classList.add("hidden");
  $("navUser").textContent = "";
  document.querySelector('.tab[data-tab="login"]').click();
  $("authView").classList.remove("hidden");
}
$("logoutBtn").addEventListener("click", () => {
  logout();
  toast("Logged out.");
});

$("profileForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy(e.submitter || $("profileForm").querySelector("button"), async () => {
    const data = await api("/auth/me", { method: "PATCH", body: { name: $("userNameInput").value } });
    setSession(data);
    renderHeader();
    await loadTickets();
    toast("Name updated.", "success");
  });
});

// ---------- Views ----------
const VIEWS = {
  attendee: { label: "🎟 Events & Tickets", el: "attendeeView", hint: "Browse events, book with sandbox checkout, show your live 30s QR or request refunds." },
  organiser: { label: "📊 Organiser", el: "organiserView", hint: "Publish events, track sales and scan tickets at the gate." },
  admin: { label: "🛡 Admin", el: "adminView", hint: "Platform totals and the fraud log of every rejected scan." },
};
const VIEWS_FOR_ROLE = { attendee: ["attendee"], organiser: ["organiser", "attendee"], admin: ["admin", "organiser", "attendee"] };

function renderHeader() {
  const u = state.user;
  $("navUser").textContent = `${u.name} · ${u.role}`;
  $("welcomeTitle").textContent = `Welcome, ${u.name}`;
  $("userNameInput").value = u.name;
  const pending = u.role === "attendee" && u.organiserRequested;
  $("organiserNotice").classList.toggle("hidden", !pending);
  $("organiserNotice").textContent = pending
    ? "⏳ Your organiser request is waiting for admin approval. Log in again after it's approved."
    : "";
  $("organiserRequestBox").classList.toggle("hidden", u.role !== "attendee" || u.organiserRequested);
}

$("passwordForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const btn = $("passwordForm").querySelector("button");
  busy(btn, async () => {
    if ($("newPassword").value !== $("newPassword2").value) throw new Error("The new passwords don't match.");
    await api("/auth/password", {
      method: "POST",
      body: { currentPassword: $("currentPassword").value, newPassword: $("newPassword").value },
    });
    $("passwordForm").reset();
    toast("Password updated.", "success");
  });
});

$("requestOrganiserBtn").addEventListener("click", () =>
  busy($("requestOrganiserBtn"), async () => {
    const data = await api("/auth/request-organiser", { method: "POST" });
    state.user = data.user;
    renderHeader();
    toast("Request sent to the admin.", "success");
  })
);

function showView(name) {
  state.view = name;
  Object.entries(VIEWS).forEach(([key, v]) => $(v.el).classList.toggle("hidden", key !== name));
  document.querySelectorAll("#viewTabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $("roleHint").textContent = VIEWS[name].hint;
  if (name !== "organiser") stopCamera();
  refreshView();
}

function refreshView() {
  if (state.view === "attendee") return Promise.all([loadEvents(), loadTickets()]);
  if (state.view === "organiser") return loadOrganiserStats();
  if (state.view === "admin") return Promise.all([loadAdmin(), loadUsers()]);
}

async function startApp() {
  // Always re-read the account: the admin may have changed this user's role since the last visit.
  try {
    const data = await api("/auth/me");
    state.user = data.user;
    localStorage.setItem("pp_user", JSON.stringify(data.user));
  } catch (err) {
    // No internet: open with the account saved on this device so saved tickets still work.
    const cached = JSON.parse(localStorage.getItem("pp_user") || "null");
    if (!cached || (navigator.onLine && !/fetch|network/i.test(err.message))) throw err;
    state.user = cached;
  }
  $("authView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("logoutBtn").classList.remove("hidden");
  renderHeader();

  const views = VIEWS_FOR_ROLE[state.user.role] || ["attendee"];
  $("viewTabs").innerHTML = views.map((v) => `<button type="button" data-view="${v}">${VIEWS[v].label}</button>`).join("");
  $("viewTabs").classList.toggle("hidden", views.length < 2);
  $("viewTabs").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
  showView(views[0]);
}

// ---------- Events ----------
let searchTimer;
$("eventSearch").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadEvents, 250);
});

async function loadEvents() {
  try {
    const q = encodeURIComponent($("eventSearch").value.trim());
    const [data, wl] = await Promise.all([api(`/events?q=${q}`), api("/waitlist/mine").catch(() => null)]);
    state.events = data.events;
    state.serverOffset = data.serverTime ? data.serverTime - Date.now() : 0;
    try {
      localStorage.setItem("pp_events", JSON.stringify(data.events));
    } catch {}
    if (wl) state.waitlist = wl.waitlist;
    renderEvents();
    renderOfferBanner();
    updateCheckout();
  } catch (err) {
    const offline = !navigator.onLine || /fetch|network/i.test(err.message);
    const cached = JSON.parse(localStorage.getItem("pp_events") || "null");
    if (offline && cached && cached.length) {
      state.events = cached;
      renderEvents();
      $("eventsContainer").insertAdjacentHTML(
        "afterbegin",
        `<p class="notice wide">📴 You're offline — showing events saved earlier. Booking works again when you're back online. Your tickets below still work.</p>`
      );
    } else {
      $("eventsContainer").innerHTML = offline
        ? `<p class="muted">📴 You're offline. Events will load when you're back online — your saved tickets below still work.</p>`
        : `<p class="muted">Could not load events: ${escapeHtml(err.message)}</p>`;
    }
  }
}

function countdown(iso) {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (ms < -6 * 3600e3) return `<span class="when ended">Ended</span>`;
  if (ms < 0) return `<span class="when live">● Happening now</span>`;
  const h = Math.floor(ms / 3600e3);
  const d = Math.floor(h / 24);
  const label = d >= 2 ? `Starts in ${d} days` : h >= 1 ? `Starts in ${h}h ${Math.floor((ms % 3600e3) / 60e3)}m` : `Starts in ${Math.max(1, Math.round(ms / 60e3))} min`;
  return `<span class="when${d < 1 ? " soon" : ""}">⏳ ${label}</span>`;
}

const stars = (n) => "★★★★★".slice(0, Math.round(n)) + "☆☆☆☆☆".slice(0, 5 - Math.round(n));
const myWait = (eventId) => state.waitlist.find((w) => w.eventId === eventId);

function bookingButton(ev) {
  const started = ev.startsAt && new Date(ev.startsAt) <= new Date();
  if (started) return `<button class="btn-ghost" type="button" disabled>Booking closed</button>`;
  const w = myWait(ev.id);
  if (w && w.status === "offered")
    return `<button class="btn-neon pulse" type="button" data-book="${ev.id}">🎉 Claim your held seat</button>`;
  if (ev.seatsLeft > 0) return `<button class="btn-cyan" type="button" data-book="${ev.id}">Book Ticket</button>`;
  if (w) return `<div class="wait-row"><span class="pill">On waitlist · #${w.position}</span>
      <button class="btn-ghost" type="button" data-leave="${ev.id}">Leave</button></div>`;
  return `<button class="btn-purple" type="button" data-join="${ev.id}">Join waitlist${ev.waiting ? ` (${ev.waiting} waiting)` : ""}</button>`;
}

function renderEvents() {
  if (!state.events.length) {
    $("eventsContainer").innerHTML = `<p class="muted">No events match your search.</p>`;
    return;
  }
  $("eventsContainer").innerHTML = state.events
    .map((ev) => {
      const left = ev.seatsLeft ?? ev.limit - ev.sold;
      const pct = Math.round((ev.sold / ev.limit) * 100);
      const selected = ev.id === state.selectedEventId ? " selected" : "";
      const tag =
        left <= 0 ? (ev.held ? `Sold out · ${ev.held} seat held for waitlist` : "Sold out") : left <= Math.max(3, ev.limit * 0.1) ? `Only ${left} left!` : "";
      const rating = ev.reviewCount
        ? `<button class="link-btn" type="button" data-reviews="${ev.id}" title="Verified attendee reviews">
             <span class="stars">${stars(ev.rating)}</span> ${ev.rating} (${ev.reviewCount})</button>`
        : "";
      return `
        <div class="event-card${selected}">
          <div class="flex-between tight">
            <h3>${escapeHtml(ev.title)}</h3>
            <span class="chip">${escapeHtml(ev.type)}</span>
          </div>
          <p class="muted">📍 ${escapeHtml(ev.venue)} · 🗓 ${escapeHtml(fmtDate(ev.startsAt))}</p>
          <p class="meta-row">${countdown(ev.startsAt)} ${rating}</p>
          ${ev.description ? `<p class="small">${escapeHtml(ev.description)}</p>` : ""}
          <p><strong>${pkr(ev.price)}</strong> · Seats left: <strong>${Math.max(0, left)}/${ev.limit}</strong>
            ${tag ? `<span class="hot">${tag}</span>` : ""}</p>
          <div class="seat-bar" title="${pct}% sold"><span style="width:${pct}%"></span></div>
          ${bookingButton(ev)}
        </div>`;
    })
    .join("");
}

$("eventsContainer").addEventListener("click", (e) => {
  const join = e.target.closest("[data-join]");
  if (join)
    return busy(join, async () => {
      await api(`/events/${join.dataset.join}/waitlist`, { method: "POST" });
      toast("You're on the waitlist. If a seat frees up, we'll hold it for you for 30 minutes.", "success");
      await loadEvents();
    });
  const leave = e.target.closest("[data-leave]");
  if (leave)
    return busy(leave, async () => {
      await api(`/events/${leave.dataset.leave}/waitlist`, { method: "DELETE" });
      toast("You left the waitlist.");
      await loadEvents();
    });
  const rev = e.target.closest("[data-reviews]");
  if (rev) return showReviews(Number(rev.dataset.reviews));

  const btn = e.target.closest("[data-book]");
  if (!btn) return;
  state.selectedEventId = Number(btn.dataset.book);
  renderEvents();
  updateCheckout();
  $("checkoutCard").scrollIntoView({ behavior: "smooth", block: "start" });
  $("ticketQty").focus({ preventScroll: true });
});

// A seat held for me (smart waitlist) -> banner with a live countdown.
function renderOfferBanner() {
  const offer = state.waitlist.find((w) => w.status === "offered");
  const banner = $("offerBanner");
  if (!offer) return banner.classList.add("hidden");
  const ms = new Date(offer.expiresAt).getTime() - (Date.now() + (state.serverOffset || 0));
  if (ms <= 0) {
    banner.classList.add("hidden");
    return loadEvents();
  }
  const m = Math.floor(ms / 60000);
  const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
  banner.innerHTML = `🎉 <strong>A seat opened up for you at ${escapeHtml(offer.title)}!</strong>
    It's held for you for <strong>${m}:${sec}</strong>.
    <button class="btn-neon" type="button" data-claim="${offer.eventId}">Claim it now</button>`;
  banner.classList.remove("hidden");
}
$("offerBanner").addEventListener("click", (e) => {
  const b = e.target.closest("[data-claim]");
  if (!b) return;
  state.selectedEventId = Number(b.dataset.claim);
  $("ticketQty").value = 1;
  renderEvents();
  updateCheckout();
  $("checkoutCard").scrollIntoView({ behavior: "smooth", block: "start" });
});

// ---------- Verified reviews ----------
async function showReviews(eventId) {
  const ev = state.events.find((x) => x.id === eventId);
  try {
    const { reviews } = await api(`/events/${eventId}/reviews`);
    $("reviewsTitle").textContent = `${ev ? ev.title : "Event"} — verified reviews`;
    $("reviewsList").innerHTML = reviews.length
      ? reviews
          .map(
            (r) => `<div class="review"><span class="stars">${stars(r.rating)}</span> <strong>${escapeHtml(r.name)}</strong>
              <span class="pill tiny">✔ Verified attendee</span>${r.comment ? `<p>${escapeHtml(r.comment)}</p>` : ""}</div>`
          )
          .join("")
      : `<p class="muted">No reviews yet.</p>`;
    $("reviewsDialog").showModal();
  } catch (err) {
    toast(err.message, "error");
  }
}
$("closeReviews").addEventListener("click", () => $("reviewsDialog").close());

// ---------- Checkout ----------
function selectedEvent() {
  return state.events.find((e) => e.id === state.selectedEventId);
}

function updateCheckout() {
  const ev = selectedEvent();
  const qty = Math.min(5, Math.max(1, Number($("ticketQty").value) || 1));
  $("checkoutSummary").value = ev ? `${ev.title} (${ev.type}) — ${pkr(ev.price)} each` : "";
  $("orderTotal").textContent = pkr(ev ? ev.price * qty : 0);
}
$("ticketQty").addEventListener("input", updateCheckout);
document.querySelectorAll(".qty-btn").forEach((b) =>
  b.addEventListener("click", () => {
    $("ticketQty").value = Math.min(5, Math.max(1, (Number($("ticketQty").value) || 1) + Number(b.dataset.step)));
    updateCheckout();
  })
);

$("payBtn").addEventListener("click", () =>
  busy($("payBtn"), async () => {
    if (!selectedEvent()) throw new Error("Please choose an event first (click 'Book Ticket').");
    $("payBtn").textContent = "Processing payment…";
    const data = await api("/orders", {
      method: "POST",
      body: { eventId: state.selectedEventId, qty: Number($("ticketQty").value), cardNumber: $("cardNumber").value },
    });
    toast(`Payment approved! ${data.tickets.length} ticket(s) · ${pkr(data.total)}`, "success");
    await Promise.all([loadEvents(), loadTickets(data.tickets[0].id)]);
  })
);

// ---------- My tickets & offline-capable live QR ----------
// The phone receives a per-ticket key once, then makes a fresh code every 30 s by itself
// (HMAC-SHA256, like a 2-factor app). Tickets + keys are saved on the device, so the QR still
// works at a gate with no signal. Screenshots still expire, and a transfer makes old keys useless.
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

async function loadTickets(selectId) {
  let tickets;
  try {
    tickets = (await api("/tickets/mine")).tickets;
    const w = loadWallet();
    w.tickets = tickets;
    // forget keys of tickets I no longer own / can't use
    for (const id of Object.keys(w.keys)) if (!tickets.some((t) => t.id === id && t.status === "valid")) delete w.keys[id];
    saveWallet(w);
    state.offlineTickets = false;
  } catch (err) {
    if (navigator.onLine && !/fetch|network/i.test(err.message)) throw err;
    tickets = loadWallet().tickets; // offline: use the copy saved on this device
    state.offlineTickets = true;
  }
  state.tickets = tickets;
  const prev = selectId || $("myTicketsSelect").value;
  $("myTicketsSelect").innerHTML = state.tickets.length
    ? state.tickets
        .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.id)} — ${escapeHtml(t.eventTitle)} (${t.status})</option>`)
        .join("")
    : `<option value="">No tickets yet</option>`;
  if (state.tickets.some((t) => t.id === prev)) $("myTicketsSelect").value = prev;
  await renderTicketDetails();
}

function currentTicket() {
  return state.tickets.find((t) => t.id === $("myTicketsSelect").value);
}

function drawQr(text) {
  state.liveQrToken = text;
  $("qrCodeBox").innerHTML = "";
  if (window.QRCode) new QRCode($("qrCodeBox"), { text, width: 125, height: 125, correctLevel: QRCode.CorrectLevel.M });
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

async function renderTicketDetails() {
  const t = currentTicket();
  const badge = $("tktStatusBadge");
  $("qrCodeBox").innerHTML = "";
  state.liveQrToken = "";
  state.qrExpiresAt = 0;
  state.qrKey = null;
  state.qrSlot = null;
  $("reviewForm").classList.add("hidden");
  $("tktOffline").textContent = "";

  const ticketButtons = ["refundBtn", "transferBtn", "calendarBtn", "directionsBtn", "copyTokenBtn", "printPdfBtn"];
  if (!t) {
    $("tktEventTitle").textContent = "No ticket yet";
    $("tktTypeOwner").textContent = "Book a ticket to see your live QR";
    $("tktExtra").textContent = "";
    badge.textContent = "STATUS: --";
    badge.className = "badge";
    ticketButtons.forEach((id) => ($(id).disabled = true));
    return;
  }
  ticketButtons.forEach((id) => ($(id).disabled = false));
  $("tktEventTitle").textContent = `${t.eventTitle} (${t.id})`;
  $("tktTypeOwner").textContent = `${t.type} · ${t.owner} · ${fmtDate(t.startsAt)}`;
  $("tktExtra").textContent = t.transferredFrom ? `🎁 Transferred to you by ${t.transferredFrom}` : "";
  badge.textContent = `STATUS: ${t.status.toUpperCase()}`;
  badge.className = `badge badge-${t.status}`;
  $("refundBtn").disabled = t.status !== "valid";
  $("transferBtn").disabled = t.status !== "valid";
  $("copyTokenBtn").disabled = t.status !== "valid";

  if (t.status !== "valid") {
    $("qrCodeBox").innerHTML = `<div class="qr-void">${t.status === "used" ? "✔ CHECKED IN" : "REFUNDED"}</div>`;
    if (t.status === "used") {
      $("reviewForm").classList.remove("hidden");
      $("reviewTitle").textContent = t.reviewed ? "Thanks for your review! You can update it:" : "You were there — rate this event:";
    }
    return;
  }

  const wallet = loadWallet();
  let keyInfo = null;
  try {
    const qr = await api(`/tickets/${encodeURIComponent(t.id)}/qr`);
    if (currentTicket()?.id !== t.id) return; // switched ticket meanwhile
    if (!qr.token) return loadTickets(); // status changed (e.g. just scanned)
    keyInfo = { key: qr.key, offset: qr.serverTime - Date.now(), slotSeconds: qr.slotSeconds };
    wallet.keys[t.id] = keyInfo;
    saveWallet(wallet);
    if (!canMakeCodes() || !qr.key) {
      // old browser without Web Crypto: show the server's code and fetch a new one each slot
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
  $("tktOffline").textContent = navigator.onLine ? "🔒 Saved on this device — works offline" : "📴 Offline mode — QR made on your phone";
  if (!navigator.onLine && !state.scrolledToTicket) {
    state.scrolledToTicket = true; // at the gate with no signal: show the ticket first
    $("ticketCardBox").scrollIntoView({ block: "center" });
  }
  await refreshOfflineCode(true);
}
$("myTicketsSelect").addEventListener("change", renderTicketDetails);

// Every second: countdown bar, new offline code when the slot changes, waitlist banner timer.
setInterval(() => {
  if (state.view === "attendee") renderOfferBanner();
  const slotSec = state.qrSlotSeconds || 30;
  let left;
  if (state.qrKey) {
    const nowSec = (Date.now() + (state.qrKey.offset || 0)) / 1000;
    left = Math.ceil(slotSec - (nowSec % slotSec));
    refreshOfflineCode();
  } else if (state.qrExpiresAt) {
    left = Math.max(0, Math.ceil((state.qrExpiresAt - Date.now()) / 1000));
    if (left === 0 && state.view === "attendee" && !document.hidden) {
      state.qrExpiresAt = 0;
      renderTicketDetails();
    }
  } else {
    $("qrTimer").textContent = "";
    $("qrTimerBar").style.width = "0%";
    return;
  }
  $("qrTimer").textContent = `QR changes in ${left}s`;
  $("qrTimerBar").style.width = `${(left / slotSec) * 100}%`;
}, 1000);

// ---------- Transfer, calendar, directions, review ----------
$("transferBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (!t) return;
  const email = prompt(`Send ${t.id} (${t.eventTitle}) to a friend.\n\nTheir PulsePass account email:`);
  if (!email) return;
  if (!confirm(`Transfer this ticket to ${email.trim()}? Your QR for it will stop working immediately.`)) return;
  busy($("transferBtn"), async () => {
    const data = await api(`/tickets/${encodeURIComponent(t.id)}/transfer`, { method: "POST", body: { email } });
    toast(`Ticket sent to ${data.to}. 🎁`, "success");
    await loadTickets();
  });
});

function icsDate(d) {
  return new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}
$("calendarBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (!t) return;
  if (!t.startsAt) return toast("This event has no date yet.", "error");
  const start = new Date(t.startsAt);
  const end = new Date(start.getTime() + 3 * 3600e3);
  const esc = (v) => String(v).replace(/[\\,;]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PulsePass//Tickets//EN",
    "BEGIN:VEVENT",
    `UID:${t.id}@pulsepass`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${esc(t.eventTitle)}`,
    `LOCATION:${esc(t.venue || "")}`,
    `DESCRIPTION:${esc(`PulsePass ticket ${t.id}. Open PulsePass at the gate to show your live QR.`)}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT2H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${esc(t.eventTitle)} starts in 2 hours`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = `${t.eventTitle.replace(/[^\w]+/g, "-")}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast("Calendar file downloaded — open it to add the event (with a 2-hour reminder).", "success");
});

$("directionsBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (!t) return;
  window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(t.venue || t.eventTitle)}`, "_blank", "noopener");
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
    toast("Thanks! Your verified review is live. ⭐", "success");
    $("reviewComment").value = "";
    await Promise.all([loadEvents(), loadTickets(t.id)]);
  });
});

$("copyTokenBtn").addEventListener("click", async () => {
  if (!state.liveQrToken) return toast("Select a valid ticket first.", "error");
  try {
    await navigator.clipboard.writeText(state.liveQrToken);
    toast("Live QR code copied. Paste it into the organiser's gate scanner.", "success");
  } catch {
    prompt("Copy this QR code:", state.liveQrToken);
  }
});

$("printPdfBtn").addEventListener("click", () => {
  if (!currentTicket()) return toast("Book a ticket first.", "error");
  window.print();
});

$("refundBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (!t) return;
  if (!confirm(`Refund ${t.id} for ${pkr(t.price)}? This cannot be undone.`)) return;
  busy($("refundBtn"), async () => {
    const data = await api(`/tickets/${encodeURIComponent(t.id)}/refund`, { method: "POST" });
    toast(`Refunded ${pkr(data.refunded)} to your sandbox card.`, "success");
    await Promise.all([loadEvents(), loadTickets()]);
  });
});

// ---------- Gate scanner ----------
async function verifyToken(raw) {
  const box = $("scanResultBox");
  if (!raw) return toast("Paste or scan a QR code first.", "error");
  try {
    const result = await api("/scan", { method: "POST", body: { token: raw } });
    box.textContent = result.reason;
    box.className = `scan-result ${result.ok ? "scan-ok" : "scan-bad"}`;
    if (navigator.vibrate) navigator.vibrate(result.ok ? 80 : [60, 60, 60]);
    $("scannerInput").value = "";
    loadOrganiserStats();
  } catch (err) {
    box.textContent = err.message;
    box.className = "scan-result scan-bad";
  }
}
$("verifyScanBtn").addEventListener("click", () => busy($("verifyScanBtn"), () => verifyToken($("scannerInput").value.trim())));
$("scannerInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("verifyScanBtn").click();
});

// Camera scanning (phone at the gate) using html5-qrcode.
let lastCameraToken = "";
async function startCamera() {
  if (!window.Html5Qrcode) return toast("Camera scanner failed to load.", "error");
  $("cameraReader").classList.remove("hidden");
  state.scanner = new Html5Qrcode("cameraReader");
  try {
    await state.scanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, (text) => {
      if (text === lastCameraToken) return; // avoid double-submitting the same frame
      lastCameraToken = text;
      verifyToken(text);
    });
    $("cameraBtn").textContent = "■ Stop camera";
  } catch (err) {
    toast(`Camera unavailable: ${err.message || err}`, "error");
    stopCamera();
  }
}
function stopCamera() {
  if (state.scanner) {
    state.scanner.stop().catch(() => {}).finally(() => state.scanner?.clear());
    state.scanner = null;
  }
  lastCameraToken = "";
  $("cameraReader").classList.add("hidden");
  $("cameraBtn").textContent = "📷 Use camera";
}
$("cameraBtn").addEventListener("click", () => (state.scanner ? stopCamera() : startCamera()));

// ---------- Organiser ----------
$("createEventForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const btn = $("createEventForm").querySelector("button[type=submit]");
  busy(btn, async () => {
    const date = $("newEventDate").value;
    await api("/events", {
      method: "POST",
      body: {
        title: $("newEventTitle").value,
        venue: $("newEventVenue").value,
        description: $("newEventDesc").value,
        type: $("newTicketType").value,
        price: Number($("newTicketPrice").value),
        limit: Number($("newTicketLimit").value),
        startsAt: date ? new Date(date).toISOString() : null,
      },
    });
    toast("Event published! 🎉", "success");
    ["newEventTitle", "newEventVenue", "newEventDesc", "newEventDate"].forEach((id) => ($(id).value = ""));
    loadOrganiserStats();
  });
});

async function loadOrganiserStats() {
  try {
    const { totals, events } = await api("/stats/organiser");
    $("orgSold").textContent = totals.sold;
    $("orgRevenue").textContent = totals.revenue.toLocaleString();
    $("orgRefunds").textContent = totals.refunds;
    $("orgCheckins").textContent = totals.checkins;
    $("crowdCount").textContent = totals.checkins;
    $("orgEventsTable").innerHTML = events.length
      ? events
          .map(
            (e) => `<tr><td>${escapeHtml(e.title)}</td><td>${e.soldCount}/${e.limit}</td>
                    <td>${e.revenue.toLocaleString()}</td><td>${e.checkins}</td></tr>`
          )
          .join("")
      : `<tr><td colspan="4" class="muted">You have not published any events yet.</td></tr>`;
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------- Admin ----------
async function loadAdmin() {
  try {
    const { counts, logs } = await api("/admin/overview");
    $("admUsers").textContent = counts.users;
    $("admEvents").textContent = counts.events;
    $("admTickets").textContent = counts.tickets;
    $("admFraud").textContent = counts.fraudAttempts;
    $("pendingBadge").textContent = counts.pendingOrganisers ? `${counts.pendingOrganisers} waiting for approval` : "";
    $("pendingBadge").classList.toggle("hidden", !counts.pendingOrganisers);
    $("adminLogsList").innerHTML = logs
      .map((l) => `<div class="log-item"><span class="muted small">${escapeHtml(new Date(l.createdAt).toLocaleString())}</span><br>${escapeHtml(l.message)}</div>`)
      .join("");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------- Admin: users ----------
let userSearchTimer;
$("userSearch").addEventListener("input", () => {
  clearTimeout(userSearchTimer);
  userSearchTimer = setTimeout(loadUsers, 250);
});

async function loadUsers() {
  try {
    const { users } = await api(`/admin/users?q=${encodeURIComponent($("userSearch").value.trim())}`);
    $("usersTable").innerHTML = users.length
      ? users
          .map((u) => {
            const self = u.id === state.user.id;
            const options = ["attendee", "organiser", "admin"]
              .map((r) => `<option value="${r}" ${r === u.role ? "selected" : ""}>${r}</option>`)
              .join("");
            return `<tr>
              <td>${escapeHtml(u.name)}<br><span class="muted small">${escapeHtml(u.email)}</span>
                ${u.organiserRequested ? `<br><span class="pending-tag">Wants to be an organiser</span>` : ""}
                ${u.locked ? `<br><span class="pending-tag">🔒 Locked (too many wrong passwords)</span>` : ""}</td>
              <td>${u.tickets}</td>
              <td><select class="role-select" data-user="${u.id}" ${self ? "disabled title='You cannot change your own role'" : ""}>${options}</select></td>
              <td class="row-actions">
                ${u.organiserRequested ? `<button class="btn-neon" type="button" data-approve="${u.id}">Approve</button>` : ""}
                ${u.locked ? `<button class="btn-cyan" type="button" data-unlock="${u.id}">Unlock</button>` : ""}
                ${self ? "" : `<button class="btn-ghost" type="button" data-reset="${u.id}" data-name="${escapeHtml(u.name)}">Reset password</button>`}
              </td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="4" class="muted">No users found.</td></tr>`;
  } catch (err) {
    toast(err.message, "error");
  }
}

async function setRole(userId, role) {
  const { user } = await api(`/admin/users/${userId}`, { method: "PATCH", body: { role } });
  toast(`${user.name} is now an ${user.role}.`, "success");
  await Promise.all([loadUsers(), loadAdmin()]);
}

$("usersTable").addEventListener("change", (e) => {
  const sel = e.target.closest("[data-user]");
  if (!sel) return;
  const role = sel.value;
  if (role === "admin" && !confirm("Give this user full admin access?")) {
    loadUsers();
    return;
  }
  setRole(sel.dataset.user, role).catch((err) => {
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
      toast(`${user.name} can log in again.`, "success");
      await loadUsers();
    });

  const reset = e.target.closest("[data-reset]");
  if (reset) {
    const pw = prompt(`New password for ${reset.dataset.name} (min 8 characters). Tell them the new password yourself.`);
    if (pw === null) return;
    busy(reset, async () => {
      const { user } = await api(`/admin/users/${reset.dataset.reset}/reset-password`, { method: "POST", body: { newPassword: pw } });
      toast(`Password for ${user.name} changed and account unlocked.`, "success");
      await loadUsers();
    });
  }
});

// Keep dashboards fresh while open (live crowd count / new fraud attempts).
setInterval(() => {
  if (document.hidden || !state.user) return;
  if (state.view === "organiser") loadOrganiserStats();
  if (state.view === "attendee" && navigator.onLine && Date.now() - (state.lastEventsLoad || 0) > 20000) {
    state.lastEventsLoad = Date.now();
    loadEvents();
  }
  if (state.view === "admin") loadAdmin();
}, 10000);

// ---------- Init ----------
// If the server is misconfigured (database / secrets), say so plainly instead of failing every login.
async function checkSetup() {
  const banner = $("setupBanner");
  if (!navigator.onLine) return;
  try {
    const res = await fetch("/api/health");
    const data = await res.json().catch(() => null);
    if (!data) throw new Error(`The server answered with status ${res.status} instead of the app's API.`);
    if (data.ok) return banner.classList.add("hidden");
    banner.innerHTML = `<strong>The site can't log anyone in yet — server setup problem:</strong><br>${escapeHtml(data.problem)}.<br><br><strong>How to fix:</strong> ${escapeHtml(data.fix)}`;
  } catch (err) {
    banner.innerHTML = `<strong>Can't reach the PulsePass server.</strong><br>${escapeHtml(err.message)}<br>Open the site from its Vercel link (not GitHub Pages).`;
  }
  banner.classList.remove("hidden");
}
checkSetup();

// ---------- Installable app + offline indicator ----------
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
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
window.addEventListener("appinstalled", () => toast("PulsePass installed! Open it from your home screen. 📲", "success"));

function updateOnline() {
  $("offlinePill").classList.toggle("hidden", navigator.onLine);
  if (navigator.onLine && state.user) refreshView();
}
window.addEventListener("online", () => {
  toast("Back online.", "success");
  updateOnline();
});
window.addEventListener("offline", () => {
  toast("You're offline — your saved tickets and QR codes still work.");
  updateOnline();
});
$("offlinePill").classList.toggle("hidden", navigator.onLine);

(async function init() {
  if (state.token) {
    try {
      await startApp();
      return;
    } catch {
      logout();
    }
  }
  $("authView").classList.remove("hidden");
})();
