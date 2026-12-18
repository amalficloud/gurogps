// Local end-to-end test: runs the real server code with DRY_RUN (no WhatsApp messages sent)
// and a scripted stand-in for Claude, then walks through a full order:
// chat → product → address → place order → QR → screenshot → owner confirms → dashboard ships.
//
//   DRY_RUN=true DATA_DIR=/tmp/gg-test npm run simulate
import crypto from "node:crypto";

process.env.DRY_RUN = "true";
process.env.OWNER_PHONE ||= "910000000001";
process.env.WHATSAPP_VERIFY_TOKEN ||= "test-verify";
process.env.WHATSAPP_APP_SECRET ||= "test-secret";
process.env.ADMIN_PASSWORD = "test-pass";

const { app } = await import("../src/server.js");
const { setClient } = await import("../src/ai.js");
const { sentLog } = await import("../src/whatsapp.js");
const { allOrders } = await import("../src/store.js");

// ---- scripted fake Claude (same response shape as the real API) ----
let n = 0;
const toolUse = (name, input = {}) => ({ type: "tool_use", id: `toolu_${++n}`, name, input });
const reply = (content, stop_reason) => ({ content, stop_reason });
setClient({
  beta: {
    messages: {
      async create({ messages }) {
        const last = messages.at(-1).content;
        if (Array.isArray(last)) return reply([{ type: "text", text: "(AI) Done ✅" }], "end_turn");
        if (/tapped.*product:vehicle/.test(last)) return reply([toolUse("update_cart", { product_id: "vehicle", quantity: 1 })], "tool_use");
        if (/order:place/.test(last)) return reply([toolUse("place_order")], "tool_use");
        if (/address/i.test(last))
          return reply([
            toolUse("save_delivery_details", { name: "Test Customer", phone: "98765 43210", address: "12 Model Town", city: "Ludhiana", pincode: "141002" }),
            toolUse("confirm_order_summary"),
          ], "tool_use");
        return reply([{ type: "text", text: "(AI) Namaste! 👋 Here are our trackers:" }, toolUse("show_products")], "tool_use");
      },
    },
  },
});

const server = app.listen(0);
const base = `http://localhost:${server.address().port}`;
const CUSTOMER = "919876543210";
const OWNER = process.env.OWNER_PHONE;
let mid = 0;

async function webhook(from, message, { badSig = false } = {}) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: from, profile: { name: from === OWNER ? "Owner" : "Test Customer" } }],
      messages: [{ id: `wamid.${++mid}`, from, timestamp: `${Date.now()}`, ...message }],
    } }] }],
  });
  const sig = "sha256=" + crypto.createHmac("sha256", badSig ? "wrong" : process.env.WHATSAPP_APP_SECRET).update(body).digest("hex");
  const res = await fetch(`${base}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, body });
  await new Promise((r) => setTimeout(r, 300)); // let background processing finish
  return res.status;
}

const step = (t) => console.log(`\n\x1b[36m━━ ${t}\x1b[0m`);
const check = (ok, label) => { console.log(`${ok ? "✅" : "❌"} ${label}`); if (!ok) process.exitCode = 1; };
const auth = { authorization: "Basic " + Buffer.from("admin:test-pass").toString("base64") };

step("Meta webhook verification");
check((await (await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=42`)).text()) === "42", "verify token accepted");
check((await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`)).status === 403, "wrong verify token rejected");
check((await webhook(CUSTOMER, { type: "text", text: { body: "hi" } }, { badSig: true })) === 401, "bad signature rejected");

step("1. Customer says hi");
await webhook(CUSTOMER, { type: "text", text: { body: "Hi, I need a GPS for my car" } });
check(sentLog.some((m) => m.interactive?.type === "list"), "product list sent");

step("2. Customer taps a product");
await webhook(CUSTOMER, { type: "interactive", interactive: { type: "list_reply", list_reply: { id: "product:vehicle", title: "Car / Bike GPS Tracker" } } });

check(sentLog.some((m) => m.to === CUSTOMER && m.image?.id === "dry-media-vehicle.png"), "product photo card sent on tap");

step("3. Customer sends address");
await webhook(CUSTOMER, { type: "text", text: { body: "My address is Test Customer, 12 Model Town, Ludhiana 141002, 9876543210" } });
check(sentLog.some((m) => m.interactive?.action?.buttons?.some((b) => b.reply.id === "order:place")), "order summary with Place order button sent");

step("4. Customer taps Place order");
await webhook(CUSTOMER, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: "order:place", title: "✅ Place order" } } });
const order = allOrders()[0];
check(order?.status === "awaiting_payment" && order.total === 3499, `order ${order?.id} created, waiting for payment`);
check(sentLog.some((m) => m.to === CUSTOMER && /Please pay ₹3,499/.test(m.image?.caption || m.text?.body || "")), "payment QR / instructions sent to customer");
check(sentLog.some((m) => m.to === OWNER && /New order/.test(m.text?.body || "")), "owner alerted about new order");

step("5. Customer sends payment screenshot");
await webhook(CUSTOMER, { type: "image", image: { id: "media123", mime_type: "image/jpeg" } });
check(allOrders()[0].status === "payment_submitted", "status → payment_submitted");
check(sentLog.some((m) => m.to === OWNER && m.interactive?.action?.buttons?.some((b) => b.reply.id === `confirm:${order.id}`)), "owner got Confirm / Reject buttons");

step("6. Owner taps Confirm");
await webhook(OWNER, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: `confirm:${order.id}`, title: "✅ Confirm" } } });
check(allOrders()[0].status === "paid", "status → paid");
check(sentLog.some((m) => m.to === CUSTOMER && /Payment confirmed/.test(m.text?.body || "")), "customer got payment confirmation");

step("7. Admin dashboard");
check((await fetch(`${base}/admin/`)).status === 401, "dashboard needs password");
const html = await (await fetch(`${base}/admin/?status=all`, { headers: auth })).text();
check(html.includes(order.id), "order listed on dashboard");
const ship = await fetch(`${base}/admin/orders/${order.id}/status`, {
  method: "POST", redirect: "manual",
  headers: { ...auth, "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ status: "shipped", note: "DTDC tracking: D123456" }),
});
check(ship.status === 303 && allOrders()[0].status === "shipped", "marked shipped from dashboard");
check(sentLog.some((m) => m.to === CUSTOMER && /shipped[\s\S]*D123456/.test(m.text?.body || "")), "customer got shipping message with tracking");

step("8. Owner types 'pending'");
await webhook(OWNER, { type: "text", text: { body: "pending" } });
check(sentLog.at(-1).to === OWNER, "owner got pending-orders summary");

server.close();
console.log(process.exitCode ? "\n❌ Some checks failed" : "\n🎉 All checks passed");
setTimeout(() => process.exit(), 500);
