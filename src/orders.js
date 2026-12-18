// Order lifecycle: payment request (QR), payment screenshot, owner confirmation, status updates.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import * as wa from "./whatsapp.js";
import { STATUS, STATUS_LABEL, getOrder, updateOrder } from "./store.js";
import { syncOrderToSheet } from "./sheets.js";

const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

export function orderSummary(order) {
  const d = order.delivery || {};
  return [
    `🧾 *Order ${order.id}*`,
    ...order.items.map((i) => `• ${i.name} × ${i.qty} = ${rupees(i.price * i.qty)}`),
    `*Total: ${rupees(order.total)}*`,
    "",
    `📍 ${d.name}, ${d.address}, ${d.city} - ${d.pincode}`,
    `📞 ${d.phone}`,
  ].join("\n");
}

// ---------- owner alerts ----------
const RE_ENGAGEMENT_ERROR = 131047; // owner hasn't messaged the business number in 24h

export async function notifyOwner(text, buttons) {
  const to = config.ownerPhone;
  if (!to) return;
  try {
    if (buttons?.length) await wa.sendButtons(to, text, buttons);
    else await wa.sendText(to, text);
  } catch (err) {
    if (err.code === RE_ENGAGEMENT_ERROR && config.wa.ownerAlertTemplate) {
      try {
        await wa.sendTemplate(to, config.wa.ownerAlertTemplate, [text.replace(/\s+/g, " ").slice(0, 900)]);
        return;
      } catch (e2) {
        console.error("Owner template alert failed:", e2.message);
      }
    }
    console.error(
      "Owner alert failed:", err.message,
      err.code === RE_ENGAGEMENT_ERROR
        ? "\n  → Send any message (e.g. 'hi') from the owner phone to the business number once a day, or set OWNER_ALERT_TEMPLATE. Orders are still on the dashboard."
        : "",
    );
  }
}

// ---------- payment QR ----------
export async function sendPaymentRequest(order) {
  const to = order.waId;
  const lines = [
    `💳 *Please pay ${rupees(order.total)}* for order *${order.id}*`,
    config.upiId ? `UPI ID: ${config.upiId}` : "",
    "Scan this QR with any UPI app (GPay, PhonePe, Paytm…).",
    "",
    "👉 After paying, *send the payment screenshot here* and we will confirm your order shortly.",
  ].filter(Boolean);

  let mediaId = null;
  try {
    mediaId = await wa.cachedMediaId(config.qrPath);
  } catch (err) {
    console.error("QR upload failed:", err.message);
  }
  if (mediaId) await wa.sendImage(to, mediaId, lines.join("\n"));
  else {
    console.error(`⚠️  Payment QR not found at ${config.qrPath} - sending text only.`);
    await wa.sendText(to, lines.join("\n"));
  }
}

// ---------- payment screenshot from customer ----------
export async function handlePaymentScreenshot(order, mediaId) {
  const { buffer, mimeType } = await wa.downloadMedia(mediaId);
  const ext = mimeType.includes("png") ? "png" : "jpg";
  const file = path.join(config.dataDir, "screenshots", `${order.id}-${Date.now()}.${ext}`);
  fs.writeFileSync(file, buffer);

  updateOrder(order.id, { status: STATUS.PAYMENT_SUBMITTED, screenshot: path.basename(file) });
  syncOrderToSheet(order);

  await wa.sendText(
    order.waId,
    `🙏 Thank you! We received your payment screenshot for *${order.id}*.\nOur team is checking it now - you'll get a confirmation here shortly.`,
  );

  // Forward to owner with Confirm / Reject buttons
  try {
    const ownerMedia = await wa.uploadMedia(file, mimeType);
    await wa.sendImage(config.ownerPhone, ownerMedia, `Payment screenshot for ${order.id}`);
  } catch (err) {
    console.error("Could not forward screenshot to owner:", err.message);
  }
  await notifyOwner(
    `💰 *Payment received - please verify*\n\n${orderSummary(order)}\n\nCustomer WhatsApp: +${order.waId}\n\nCheck your bank/UPI app, then tap a button:`,
    [
      { id: `confirm:${order.id}`, title: "✅ Confirm" },
      { id: `reject:${order.id}`, title: "❌ Reject" },
    ],
  );
}

// ---------- status changes (from owner buttons or dashboard) ----------
const CUSTOMER_MESSAGE = {
  [STATUS.PAID]: (o) =>
    `✅ *Payment confirmed!*\nOrder *${o.id}* (${rupees(o.total)}) is confirmed and is being packed.\nWe'll share shipping details soon. Thank you for choosing ${config.businessName}! 🚗📍`,
  [STATUS.PAYMENT_REJECTED]: (o) =>
    `⚠️ We couldn't verify the payment for order *${o.id}*.${o.note ? `\nReason: ${o.note}` : ""}\nPlease check and send the correct payment screenshot here, or reply and our team will help you.`,
  [STATUS.SHIPPED]: (o) =>
    `📦 Your order *${o.id}* has been shipped!${o.note ? `\n${o.note}` : ""}`,
  [STATUS.DELIVERED]: (o) =>
    `🎉 Your order *${o.id}* has been delivered. Need help with installation or the tracking app? Just message us here.`,
  [STATUS.CANCELLED]: (o) =>
    `Your order *${o.id}* has been cancelled.${o.note ? `\n${o.note}` : ""} If this is a mistake, please reply here.`,
};

/** Change status, update the sheet and tell the customer. Returns {order, notified, error}. */
export async function setOrderStatus(orderId, status, note) {
  if (!STATUS_LABEL[status]) throw new Error(`Unknown status ${status}`);
  const order = updateOrder(orderId, { status, ...(note !== undefined ? { note } : {}) });
  if (!order) throw new Error(`Order ${orderId} not found`);
  syncOrderToSheet(order);

  const msg = CUSTOMER_MESSAGE[status];
  if (!msg) return { order, notified: false };
  try {
    await wa.sendText(order.waId, msg(order));
    return { order, notified: true };
  } catch (err) {
    console.error(`Could not message customer for ${order.id}:`, err.message);
    return { order, notified: false, error: err.message };
  }
}

/** Owner tapped Confirm/Reject on WhatsApp. */
export async function handleOwnerButton(buttonId) {
  const [action, orderId] = buttonId.split(":");
  const order = getOrder(orderId);
  if (!order) return wa.sendText(config.ownerPhone, `Order ${orderId} not found.`);

  if (order.status !== STATUS.PAYMENT_SUBMITTED) {
    return wa.sendText(
      config.ownerPhone,
      `Order ${order.id} is already "${STATUS_LABEL[order.status]}". Use the dashboard to change it.`,
    );
  }
  const status = action === "confirm" ? STATUS.PAID : STATUS.PAYMENT_REJECTED;
  const { notified } = await setOrderStatus(order.id, status);
  await wa.sendText(
    config.ownerPhone,
    `${status === STATUS.PAID ? "✅ Confirmed" : "❌ Rejected"} ${order.id}. ${notified ? "Customer has been informed." : "⚠️ Could not message the customer - please contact them."}`,
  );
}
