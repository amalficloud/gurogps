// Tiny JSON-file database. Fine for a small business (thousands of orders).
// Keep DATA_DIR on a persistent disk when you deploy.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const DB_FILE = path.join(config.dataDir, "db.json");
fs.mkdirSync(path.join(config.dataDir, "screenshots"), { recursive: true });

const empty = () => ({ orders: {}, customers: {}, seenMessageIds: [], counter: 0 });

let db = empty();
if (fs.existsSync(DB_FILE)) {
  try {
    db = { ...empty(), ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) };
  } catch (err) {
    console.error("Could not read db.json, starting fresh (old file kept as db.broken.json)", err);
    fs.copyFileSync(DB_FILE, path.join(config.dataDir, "db.broken.json"));
  }
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  }, 200);
}

export function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  }
}

// ---------- duplicate webhook protection ----------
export function alreadySeen(messageId) {
  if (db.seenMessageIds.includes(messageId)) return true;
  db.seenMessageIds.push(messageId);
  if (db.seenMessageIds.length > 2000) db.seenMessageIds.splice(0, 1000);
  save();
  return false;
}

// ---------- customers (cart, delivery details, chat history) ----------
const CHAT_RESET_HOURS = 12;

export function getCustomer(waId, profileName) {
  let c = db.customers[waId];
  if (!c) {
    c = db.customers[waId] = {
      waId,
      profileName: profileName || "",
      cart: {},
      delivery: null,
      history: [],
      lastSeen: Date.now(),
    };
  }
  if (profileName) c.profileName = profileName;
  // Start a fresh AI conversation after a long gap (cart + address are kept).
  if (Date.now() - c.lastSeen > CHAT_RESET_HOURS * 3600_000) c.history = [];
  c.lastSeen = Date.now();
  save();
  return c;
}

export function saveCustomer() {
  save();
}

// ---------- orders ----------
export const STATUS = {
  AWAITING_PAYMENT: "awaiting_payment",
  PAYMENT_SUBMITTED: "payment_submitted",
  PAID: "paid",
  PAYMENT_REJECTED: "payment_rejected",
  SHIPPED: "shipped",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
};

export const STATUS_LABEL = {
  awaiting_payment: "Waiting for payment",
  payment_submitted: "Payment screenshot received – needs check",
  paid: "Paid – being packed",
  payment_rejected: "Payment not verified",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

function newOrderId() {
  db.counter += 1;
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `GG-${ymd}-${String(db.counter).padStart(4, "0")}`;
}

export function createOrder({ waId, items, total, delivery }) {
  const id = newOrderId();
  const now = new Date().toISOString();
  const order = {
    id,
    waId,
    items, // [{id, name, price, qty}]
    total,
    delivery, // {name, phone, address, city, pincode}
    status: STATUS.AWAITING_PAYMENT,
    screenshot: null,
    note: "",
    createdAt: now,
    updatedAt: now,
    history: [{ at: now, status: STATUS.AWAITING_PAYMENT }],
  };
  db.orders[id] = order;
  save();
  return order;
}

export function getOrder(id) {
  return db.orders[(id || "").toUpperCase()] || null;
}

export function updateOrder(id, patch) {
  const order = getOrder(id);
  if (!order) return null;
  Object.assign(order, patch, { updatedAt: new Date().toISOString() });
  if (patch.status) order.history.push({ at: order.updatedAt, status: patch.status });
  save();
  return order;
}

export function ordersForCustomer(waId) {
  return Object.values(db.orders)
    .filter((o) => o.waId === waId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function latestOrderAwaitingPayment(waId) {
  return ordersForCustomer(waId).find(
    (o) => o.status === STATUS.AWAITING_PAYMENT || o.status === STATUS.PAYMENT_REJECTED,
  );
}

export function allOrders() {
  return Object.values(db.orders).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
