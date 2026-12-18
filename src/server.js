import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import express from "express";
import { config, checkConfig } from "./config.js";
import * as wa from "./whatsapp.js";
import { alreadySeen, allOrders, flush, getCustomer, latestOrderAwaitingPayment, STATUS, STATUS_LABEL } from "./store.js";
import { handleOwnerButton, handlePaymentScreenshot } from "./orders.js";
import { replyWithAI, sendProductCard } from "./ai.js";
import { adminRouter } from "./admin.js";

checkConfig();
const app = express();

app.get("/", (_req, res) => res.send(`${config.businessName} WhatsApp bot is running ✅`));

// ---------- Meta webhook verification ----------
app.get("/webhook", (req, res) => {
  if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === config.wa.verifyToken) {
    return res.status(200).send(req.query["hub.challenge"]);
  }
  res.sendStatus(403);
});

// ---------- incoming messages ----------
function validSignature(req) {
  if (config.dryRun && !config.wa.appSecret) return true;
  const sig = req.get("x-hub-signature-256") || "";
  const expected = "sha256=" + crypto.createHmac("sha256", config.wa.appSecret).update(req.body).digest("hex");
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

app.post("/webhook", express.raw({ type: "*/*", limit: "2mb" }), (req, res) => {
  if (!validSignature(req)) return res.sendStatus(401);
  res.sendStatus(200); // answer Meta right away, then work in the background
  let body;
  try {
    body = JSON.parse(req.body.toString("utf8"));
  } catch {
    return;
  }
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const names = Object.fromEntries((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const msg of value.messages || []) {
        if (alreadySeen(msg.id)) continue;
        enqueue(msg.from, () => handleMessage(msg, names[msg.from]));
      }
    }
  }
});

// One message at a time per customer, so replies stay in order.
const queues = new Map();
export function enqueue(waId, task) {
  const prev = queues.get(waId) || Promise.resolve();
  const next = prev.then(task).catch((err) => console.error(`Error handling message from ${waId}:`, err));
  queues.set(waId, next);
  next.finally(() => queues.get(waId) === next && queues.delete(waId));
  return next;
}

export async function handleMessage(msg, profileName) {
  const from = msg.from;
  wa.markRead(msg.id);
  const reply = msg.interactive?.button_reply || msg.interactive?.list_reply || null;
  const buttonId = reply?.id || msg.button?.payload || "";

  // ----- owner -----
  if (from === config.ownerPhone) {
    if (/^(confirm|reject):/.test(buttonId)) return handleOwnerButton(buttonId);
    const text = (msg.text?.body || "").trim().toLowerCase();
    if (["pending", "orders", "help", "hi", "hello"].includes(text)) {
      const pending = allOrders().filter((o) => [STATUS.PAYMENT_SUBMITTED, STATUS.PAID].includes(o.status));
      return wa.sendText(
        from,
        pending.length
          ? `📋 *Orders needing action*\n${pending.map((o) => `• ${o.id} – ₹${o.total} – ${STATUS_LABEL[o.status]}`).join("\n")}\n\nManage all orders on the dashboard.`
          : "✅ No orders need action right now. (Owner alerts are active for the next 24 hours.)",
      );
    }
    // Anything else from the owner's number is treated like a normal customer chat (handy for testing).
  }

  const customer = getCustomer(from, profileName);

  // ----- payment screenshot -----
  if (msg.type === "image" || (msg.type === "document" && msg.document?.mime_type?.startsWith("image/"))) {
    const pending = latestOrderAwaitingPayment(from);
    const mediaId = msg.image?.id || msg.document?.id;
    if (pending) return handlePaymentScreenshot(pending, mediaId);
    return replyWithAI(customer, `[Customer sent an image${msg.image?.caption ? ` with caption: "${msg.image.caption}"` : ""}. They have no order waiting for payment.]`);
  }
  if (msg.type === "document" && msg.document?.mime_type === "application/pdf" && latestOrderAwaitingPayment(from)) {
    return wa.sendText(from, "Please send the payment proof as a *screenshot/photo* (not a PDF) so we can verify it quickly 🙏");
  }

  // ----- everything else goes to the AI -----
  let text;
  if (msg.type === "text") text = msg.text.body;
  else if (reply?.id?.startsWith("product:")) {
    const sent = await sendProductCard(from, reply.id.slice(8)).catch((err) => (console.error("Product card failed:", err.message), false));
    text = `[Customer tapped product: "${reply.title}" (id: ${reply.id})${sent ? ". Its photo card with price was already sent - don't repeat the details; ask if they want to order it and how many." : ""}]`;
  } else if (reply) text = `[Customer tapped: "${reply.title}" (id: ${reply.id})]`;
  else if (msg.type === "button") text = `[Customer tapped: "${msg.button.text}"]`;
  else if (msg.type === "location") {
    const l = msg.location;
    text = `[Customer shared a location: ${[l.name, l.address].filter(Boolean).join(", ") || "no address"} (lat ${l.latitude}, long ${l.longitude}). Ask for the full written address and pincode if missing.]`;
  } else if (msg.type === "audio") {
    return wa.sendText(from, "Sorry, I can't listen to voice notes yet 🙏 Please type your message.");
  } else text = `[Customer sent a ${msg.type} message that can't be shown.]`;

  return replyWithAI(customer, text);
}

app.get("/admin", (req, res, next) => (req.originalUrl.split("?")[0] === "/admin" ? res.redirect(301, "/admin/") : next()));
app.use("/admin", adminRouter);

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  app.listen(config.port, () => {
    console.log(`🚀 ${config.businessName} bot listening on http://localhost:${config.port}`);
    console.log(`   Webhook URL:  <your public URL>/webhook`);
    console.log(`   Dashboard:    http://localhost:${config.port}/admin/`);
    if (config.dryRun) console.log("   DRY_RUN is on: WhatsApp messages are printed, not sent.");
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { flush(); process.exit(0); });
}

export { app };
