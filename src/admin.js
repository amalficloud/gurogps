// Password-protected admin dashboard at /admin – Guro GPS brand (design-system/guro-gps/MASTER.md)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { config } from "./config.js";
import { allOrders, getOrder, STATUS, STATUS_LABEL } from "./store.js";
import { setOrderStatus } from "./orders.js";

export const adminRouter = express.Router();
const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

const safeEqual = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

adminRouter.use((req, res, next) => {
  const [scheme, encoded] = (req.headers.authorization || "").split(" ");
  if (scheme === "Basic" && encoded && config.admin.password) {
    const [user, ...rest] = Buffer.from(encoded, "base64").toString().split(":");
    if (safeEqual(user, config.admin.user) && safeEqual(rest.join(":"), config.admin.password)) return next();
  }
  res.set("WWW-Authenticate", 'Basic realm="Guro GPS Admin"').status(401).send("Login required");
});

// Brand assets (logo + fonts)
adminRouter.use("/assets/fonts", express.static(root("scripts/cards/fonts"), { maxAge: "30d" }));
adminRouter.get("/assets/logo.svg", (_req, res) => res.sendFile(root("brand/logo-horizontal-white.svg")));
adminRouter.get("/assets/mark.svg", (_req, res) => res.sendFile(root("brand/logo-mark.svg")));

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
const ist = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

// Lucide-style icons (24x24, stroke)
const ICON = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  rupee: '<path d="M6 3h12M6 8h12M6 13l8.5 8M6 13h3a5 5 0 0 0 0-10"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  pin: '<path d="M20 10c0 5-8 12-8 12s-8-7-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
};
const icon = (name, size = 18) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;

const STATUS_STYLE = {
  awaiting_payment: { tone: "slate", icon: "clock" },
  payment_submitted: { tone: "amber", icon: "alert" },
  paid: { tone: "green", icon: "check" },
  payment_rejected: { tone: "red", icon: "x" },
  shipped: { tone: "blue", icon: "truck" },
  delivered: { tone: "teal", icon: "box" },
  cancelled: { tone: "red", icon: "ban" },
};

// [next status, button label, style, icon]
const ACTIONS = {
  [STATUS.AWAITING_PAYMENT]: [[STATUS.PAID, "Mark paid", "go", "check"], [STATUS.CANCELLED, "Cancel order", "danger", "ban"]],
  [STATUS.PAYMENT_SUBMITTED]: [[STATUS.PAID, "Confirm payment", "go", "check"], [STATUS.PAYMENT_REJECTED, "Reject payment", "danger", "x"]],
  [STATUS.PAYMENT_REJECTED]: [[STATUS.PAID, "Mark paid", "go", "check"], [STATUS.CANCELLED, "Cancel order", "danger", "ban"]],
  [STATUS.PAID]: [[STATUS.SHIPPED, "Mark shipped", "primary", "truck"], [STATUS.CANCELLED, "Cancel order", "danger", "ban"]],
  [STATUS.SHIPPED]: [[STATUS.DELIVERED, "Mark delivered", "go", "box"]],
  [STATUS.DELIVERED]: [],
  [STATUS.CANCELLED]: [],
};

const NEEDS_ACTION = [STATUS.PAYMENT_SUBMITTED, STATUS.PAID];

const pill = (status) => {
  const s = STATUS_STYLE[status] || { tone: "slate", icon: "clock" };
  return `<span class="pill t-${s.tone}">${icon(s.icon, 16)}${esc(STATUS_LABEL[status] || status)}</span>`;
};

function orderCard(o) {
  const d = o.delivery || {};
  const actions = (ACTIONS[o.status] || []).map(([s, label, style, ic]) => `
    <form method="post" action="orders/${esc(o.id)}/status" data-order="${esc(o.id)}" data-label="${esc(label)}" data-status="${s}">
      <input type="hidden" name="status" value="${s}"><input type="hidden" name="note" value="">
      <button class="btn ${style}">${icon(ic)}${label}</button>
    </form>`).join("");
  return `<article class="order ${o.status === STATUS.PAYMENT_SUBMITTED ? "attention" : ""}">
    <header>
      <div><h3>${esc(o.id)}</h3><time>${ist(o.createdAt)}</time></div>
      ${pill(o.status)}
    </header>
    ${o.note ? `<p class="note">${esc(o.note)}</p>` : ""}
    <dl>
      <div><dt>Customer</dt><dd><b>${esc(d.name)}</b>${d.phone ? `<span class="sub">${icon("phone", 14)}${esc(d.phone)}</span>` : ""}</dd></div>
      <div><dt>Address</dt><dd>${esc(d.address)}, ${esc(d.city)} – ${esc(d.pincode)}</dd></div>
      <div><dt>Items</dt><dd>${o.items.map((i) => `${esc(i.name)} × ${i.qty}`).join("<br>")}</dd></div>
      <div><dt>Total</dt><dd class="total">${rupees(o.total)}</dd></div>
    </dl>
    <footer>
      <div class="links">
        <a class="btn ghost" href="https://wa.me/${esc(o.waId)}" target="_blank" rel="noopener">${icon("chat")}WhatsApp</a>
        ${o.screenshot ? `<a class="btn ghost" href="orders/${esc(o.id)}/screenshot" target="_blank">${icon("image")}Payment proof</a>` : ""}
      </div>
      <div class="actions">${actions}</div>
    </footer>
  </article>`;
}

adminRouter.get("/", (req, res) => {
  const all = allOrders();
  const filter = req.query.status || "needs-action";
  const orders = all.filter((o) =>
    filter === "all" ? true : filter === "needs-action" ? NEEDS_ACTION.includes(o.status) : o.status === filter,
  );
  // Most urgent first: payments waiting to be checked, then orders to ship (newest first within each).
  if (filter === "needs-action") orders.sort((a, b) => NEEDS_ACTION.indexOf(a.status) - NEEDS_ACTION.indexOf(b.status));
  const count = (fn) => all.filter(fn).length;
  const today = new Date().toDateString();
  const paidToday = all
    .filter((o) => [STATUS.PAID, STATUS.SHIPPED, STATUS.DELIVERED].includes(o.status) && new Date(o.createdAt).toDateString() === today)
    .reduce((s, o) => s + o.total, 0);
  const toVerify = count((o) => o.status === STATUS.PAYMENT_SUBMITTED);
  const toShip = count((o) => o.status === STATUS.PAID);

  const filters = [
    ["needs-action", "Needs action", count((o) => NEEDS_ACTION.includes(o.status))],
    ["all", "All", all.length],
    ...Object.entries(STATUS_LABEL).map(([k, l]) => [k, l.split(" – ")[0], count((o) => o.status === k)]),
  ];
  const flash = req.query.msg
    ? `<div class="flash ${req.query.msg.startsWith("Error") || req.query.msg.includes("NOT") ? "bad" : ""}" role="status">${esc(req.query.msg)}</div>`
    : "";

  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="60">
<meta name="theme-color" content="#0F172A">
<title>Orders – ${esc(config.businessName)}</title>
<link rel="icon" href="assets/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/fonts/fonts.css">
<style>
  :root{
    --bg:#0F172A; --card:#192134; --card2:#1F2A40; --border:rgba(255,255,255,.08);
    --fg:#FFFFFF; --muted:#94A3B8; --primary:#EA580C; --secondary:#F97316; --accent:#059669; --destructive:#DC2626;
    --font-head:"Outfit",system-ui,sans-serif; --font-body:"Rubik",system-ui,sans-serif;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 var(--font-body)}
  a{color:inherit}
  :focus-visible{outline:3px solid var(--secondary);outline-offset:2px;border-radius:8px}
  .top{position:sticky;top:0;z-index:5;background:rgba(15,23,42,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--border)}
  .top .in{max-width:1280px;margin:auto;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px}
  .top img{height:34px;display:block}
  .top small{color:var(--muted);font-size:13px;text-align:right}
  main{max-width:1280px;margin:auto;padding:16px}
  h1{font:700 26px/1.2 var(--font-head);margin:8px 0 16px}
  .flash{background:var(--card);border:1px solid var(--border);border-left:4px solid var(--accent);border-radius:12px;padding:12px 16px;margin-bottom:16px}
  .flash.bad{border-left-color:var(--destructive)}
  .stats{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-bottom:20px}
  .stat{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:14px 16px;display:flex;gap:12px;align-items:center}
  .stat .ic{flex:none;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:var(--card2);color:var(--muted)}
  .stat b{display:block;font:700 24px/1.1 var(--font-head)}
  .stat span{color:var(--muted);font-size:14px}
  .stat.hot{border-color:rgba(249,115,22,.6);box-shadow:0 0 0 1px rgba(249,115,22,.25) inset}
  .stat.hot .ic{background:rgba(249,115,22,.15);color:var(--secondary)}
  .filters{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin-bottom:16px;scrollbar-width:thin}
  .filters a{flex:none;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border-radius:999px;background:var(--card);border:1px solid var(--border);text-decoration:none;color:var(--muted);font-weight:500;font-size:15px}
  .filters a .n{background:var(--card2);color:var(--fg);border-radius:999px;padding:1px 8px;font-size:13px}
  .filters a.on{background:var(--secondary);border-color:var(--secondary);color:#000}
  .filters a.on .n{background:rgba(0,0,0,.18);color:#000}
  .list{display:grid;gap:14px}
  .order{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:16px}
  .order.attention{border-color:rgba(245,158,11,.55)}
  .order header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
  .order h3{margin:0;font:700 19px/1.2 var(--font-head);letter-spacing:.3px}
  .order time{color:var(--muted);font-size:14px}
  .note{margin:10px 0 0;padding:8px 12px;border-radius:10px;background:var(--card2);color:var(--muted);font-size:14px}
  dl{margin:14px 0;display:grid;gap:10px}
  dl div{display:grid;grid-template-columns:90px 1fr;gap:8px}
  dt{color:var(--muted);font-size:14px}
  dd{margin:0;overflow-wrap:anywhere}
  .sub{display:flex;align-items:center;gap:6px;color:var(--muted);font-size:14px}
  .total{font:700 20px var(--font-head);color:var(--secondary)}
  .order footer{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;border-top:1px solid var(--border);padding-top:14px}
  .links,.actions{display:flex;flex-wrap:wrap;gap:8px}
  .actions form{margin:0}
  @media (max-width:767px){
    .links,.actions{width:100%}
    .links>*,.actions form{flex:1 1 0}
    .actions form .btn,.links .btn{width:100%;padding:0 10px}
  }
  .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 16px;border-radius:12px;border:1px solid transparent;
    font:600 15px var(--font-body);cursor:pointer;text-decoration:none;transition:filter .15s,background .15s}
  .btn:hover{filter:brightness(1.1)}
  .btn.go{background:var(--accent);color:#000}
  .btn.primary{background:var(--secondary);color:#000}
  .btn.danger{background:transparent;color:#FCA5A5;border-color:rgba(220,38,38,.6)}
  .btn.ghost{background:var(--card2);color:var(--fg);border-color:var(--border)}
  .pill{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;font-size:14px;font-weight:600;border:1px solid}
  .t-slate{color:#CBD5E1;background:rgba(148,163,184,.12);border-color:rgba(148,163,184,.3)}
  .t-amber{color:#FCD34D;background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.4)}
  .t-green{color:#6EE7B7;background:rgba(16,185,129,.12);border-color:rgba(16,185,129,.4)}
  .t-red{color:#FCA5A5;background:rgba(220,38,38,.12);border-color:rgba(220,38,38,.4)}
  .t-blue{color:#93C5FD;background:rgba(59,130,246,.12);border-color:rgba(59,130,246,.4)}
  .t-teal{color:#5EEAD4;background:rgba(20,184,166,.12);border-color:rgba(20,184,166,.4)}
  .empty{text-align:center;color:var(--muted);padding:48px 16px;background:var(--card);border:1px dashed var(--border);border-radius:18px}
  @media (min-width:768px){
    main{padding:24px}
    .stats{grid-template-columns:repeat(4,1fr)}
    .list{grid-template-columns:repeat(2,1fr)}
  }
  @media (min-width:1200px){ .list{grid-template-columns:repeat(3,1fr)} }
  @media (prefers-reduced-motion:reduce){ *{transition:none!important} }
</style></head><body>
<div class="top"><div class="in">
  <img src="assets/logo.svg" alt="${esc(config.businessName)}">
  <small>WhatsApp orders<br>Updated ${new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" })}</small>
</div></div>
<main>
  ${flash}
  <section class="stats" aria-label="Summary">
    <div class="stat ${toVerify ? "hot" : ""}"><div class="ic">${icon("alert", 20)}</div><div><b>${toVerify}</b><span>Payments to verify</span></div></div>
    <div class="stat ${toShip ? "hot" : ""}"><div class="ic">${icon("truck", 20)}</div><div><b>${toShip}</b><span>Paid, to ship</span></div></div>
    <div class="stat"><div class="ic">${icon("rupee", 20)}</div><div><b>${rupees(paidToday)}</b><span>Paid orders today</span></div></div>
    <div class="stat"><div class="ic">${icon("list", 20)}</div><div><b>${all.length}</b><span>Total orders</span></div></div>
  </section>
  <nav class="filters" aria-label="Filter orders">${filters
    .map(([k, l, n]) => `<a class="${k === filter ? "on" : ""}" ${k === filter ? 'aria-current="page"' : ""} href="?status=${k}">${esc(l)}<span class="n">${n}</span></a>`)
    .join("")}</nav>
  <h1>${esc(filters.find(([k]) => k === filter)?.[1] || "Orders")}</h1>
  <section class="list">${orders.map(orderCard).join("") || `<div class="empty">No orders here right now.</div>`}</section>
</main>
<script>
document.querySelectorAll("form[data-status]").forEach((form) => form.addEventListener("submit", (e) => {
  const s = form.dataset.status, id = form.dataset.order;
  const prompts = {
    shipped: "Tracking details for the customer (courier + tracking number). Optional:",
    payment_rejected: "Reason shown to the customer (optional):",
    cancelled: "Reason shown to the customer (optional):",
  };
  if (prompts[s]) {
    const note = prompt(form.dataset.label + " – " + id + "\\n\\n" + prompts[s], "");
    if (note === null) return e.preventDefault();
    form.note.value = note;
  } else if (!confirm(form.dataset.label + " for " + id + "?\\nThe customer will get a WhatsApp message.")) {
    e.preventDefault();
  }
}));
</script>
</body></html>`);
});

adminRouter.post("/orders/:id/status", express.urlencoded({ extended: false }), async (req, res) => {
  const { status, note } = req.body;
  try {
    const { order, notified, error } = await setOrderStatus(req.params.id, status, note || undefined);
    const msg = `${order.id} is now "${STATUS_LABEL[status]}". ${notified ? "Customer informed on WhatsApp." : error ? `Customer NOT informed: ${error}` : ""}`;
    res.redirect(303, `./../../?status=all&msg=${encodeURIComponent(msg)}`);
  } catch (err) {
    res.redirect(303, `./../../?msg=${encodeURIComponent(`Error: ${err.message}`)}`);
  }
});

adminRouter.get("/orders/:id/screenshot", (req, res) => {
  const order = getOrder(req.params.id);
  if (!order?.screenshot) return res.status(404).send("No screenshot");
  const file = path.join(config.dataDir, "screenshots", path.basename(order.screenshot));
  if (!fs.existsSync(file)) return res.status(404).send("File missing");
  res.sendFile(file);
});
