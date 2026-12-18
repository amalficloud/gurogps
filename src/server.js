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

// Privacy policy page (Meta requires a public URL before the app can go Live).
app.get("/privacy", (_req, res) => {
  const name = config.businessName;
  res.type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Privacy Policy – ${name}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#0f172a}h1{font-size:26px}h2{font-size:18px;margin-top:28px}</style>
</head><body>
<h1>${name} – Privacy Policy</h1>
<p>This policy explains how ${name} handles information when you chat with us or order on WhatsApp.</p>
<h2>What we collect</h2>
<p>Your WhatsApp number and name, the messages you send us, the products you order, your delivery name, address and pincode, and payment screenshots you share.</p>
<h2>How we use it</h2>
<p>Only to answer your questions, take and deliver your order, confirm your payment and send you order updates. Replies may be written with the help of an AI assistant.</p>
<h2>Who we share it with</h2>
<p>Our service providers that run this chat: Meta (WhatsApp), Anthropic (AI replies), our hosting provider and Google Sheets (order records), plus the courier that delivers your order. We do not sell your data.</p>
<h2>How long we keep it</h2>
<p>Order records are kept as long as needed for delivery, warranty, support and legal requirements. Chat history used for replies is cleared after inactivity.</p>
<h2>Your choices</h2>
<p>To see, correct or delete your data, or to stop messages, message us on WhatsApp and say so.</p>
</body></html>`);
});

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
  if (!validSignature(req)) {
    console.warn("⛔ Webhook call rejected: signature does not match. Check WHATSAPP_APP_SECRET on Render (App settings → Basic → App secret).");
    return res.sendStatus(401);
  }
  res.sendStatus(200); // answer Meta right away, then work in the background
  let body;
  try {
    body = JSON.parse(req.body.toString("utf8"));
  } catch {
    console.warn("⚠️ Webhook body was not valid JSON");
    return;
  }
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      if (change.field && change.field !== "messages") console.log(`📨 Webhook: ${change.field} (ignored)`);
      // Delivery reports: log failures so problems (expired token, number not allowed…) show in the logs.
      for (const st of value.statuses || []) {
        if (st.status === "failed") {
          const e = st.errors?.[0] || {};
          console.warn(`❌ WhatsApp could not deliver a message to …${String(st.recipient_id).slice(-4)}: ${e.code} ${e.title || ""} ${e.error_data?.details || ""}`);
        }
      }
      const names = Object.fromEntries((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const msg of value.messages || []) {
        console.log(`📩 ${msg.type} message from …${String(msg.from).slice(-4)}`);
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
