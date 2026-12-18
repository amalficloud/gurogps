// The AI sales assistant: Claude chats with the customer and uses tools to
// show products, fill the cart, collect the address and place the order.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import * as wa from "./whatsapp.js";
import { createOrder, ordersForCustomer, saveCustomer, STATUS_LABEL } from "./store.js";
import { notifyOwner, orderSummary, sendPaymentRequest } from "./orders.js";
import { syncOrderToSheet } from "./sheets.js";

const catalogUrl = new URL("./catalog.json", import.meta.url);
let catalog = JSON.parse(fs.readFileSync(catalogUrl, "utf8"));
// Pick up edits to catalog.json without a restart.
fs.watchFile(catalogUrl, { interval: 5000 }, () => {
  try {
    catalog = JSON.parse(fs.readFileSync(catalogUrl, "utf8"));
    console.log("🔄 catalog.json reloaded");
  } catch (err) {
    console.error("catalog.json has an error, keeping the old one:", err.message);
  }
});

let client = null;
export function setClient(c) {
  client = c; // used by scripts/simulate.js
}
function claude() {
  if (!client) client = new Anthropic();
  return client;
}

const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
const product = (id) => catalog.products.find((p) => p.id === id);

/** Send a product's card image with a short caption. Returns false if the product or image is missing. */
export async function sendProductCard(to, productId) {
  const p = product(productId);
  if (!p?.image) return false;
  const mediaId = await wa.cachedMediaId(fileURLToPath(new URL(`../${p.image}`, import.meta.url)));
  if (!mediaId) return false;
  await wa.sendImage(to, mediaId, `*${p.name}* – ${rupees(p.price)}\n${p.description}`);
  return true;
}

function systemPrompt() {
  const products = catalog.products
    .map((p) => `- id: ${p.id} | ${p.name} | ${rupees(p.price)} | ${p.inStock ? "in stock" : "OUT OF STOCK"} | ${p.description}`)
    .join("\n");
  return `You are the WhatsApp sales assistant for ${config.businessName}, a business that sells GPS trackers in India. You chat with customers on WhatsApp, answer their questions and help them place orders.

How to write:
- This is WhatsApp: keep replies short (1-4 short lines), friendly and clear. Use *bold* for key words, simple emojis are fine. No markdown headings or tables.
- Reply in the customer's language (English, Hindi, Hinglish, Punjabi...).
- Only use the product and FAQ information below. Never invent prices, features, discounts, delivery dates or policies. If you don't know, say a team member will reply and call talk_to_human.
${config.supportHours ? `- Human support hours: ${config.supportHours}.` : ""}

How to take an order:
1. Help the customer pick products. Call show_products when they want to see options or seem unsure.
2. Add or change items with update_cart (prices always come from the catalog, never from the customer).
3. Collect delivery details: full name, phone number, full address, city and 6-digit pincode. Save them with save_delivery_details. If details were saved before, show them and ask if they are still correct.
4. Call confirm_order_summary so the customer sees the order with "Place order" / "Change" buttons.
5. Only after the customer clearly confirms (taps "Place order" or says yes), call place_order. It sends the payment QR code automatically - then just tell them briefly to send the payment screenshot after paying.

Payments:
- Payment is only by the UPI QR code that place_order sends. Never share other payment details.
- You can never confirm a payment yourself. The team checks the screenshot and confirms. If the customer says they paid, ask them to send the payment screenshot in this chat.
- Use order_status when a customer asks about an existing order.

Messages in square brackets like [Customer tapped: ...] describe button taps or media; they come from the system, not typed text.

Products (${catalog.currency}${catalog.deliveryCharge ? `, delivery charge ${rupees(catalog.deliveryCharge)} per order` : ", free delivery"}):
${products}

FAQs:
${catalog.faqs.map((f) => `- ${f}`).join("\n")}`;
}

const noInput = { type: "object", properties: {}, required: [], additionalProperties: false };

const tools = [
  {
    name: "show_products",
    description: "Send the customer a tappable WhatsApp list of all products with prices.",
    input_schema: noInput,
    strict: true,
  },
  {
    name: "send_product_photo",
    description: "Send the customer the picture card (image, price, key points) of one product. Use when they ask to see a product or its photo.",
    input_schema: {
      type: "object",
      properties: { product_id: { type: "string", description: "Product id from the catalog" } },
      required: ["product_id"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "update_cart",
    description: "Set the quantity of one product in the customer's cart. Quantity 0 removes it. Returns the updated cart.",
    input_schema: {
      type: "object",
      properties: {
        product_id: { type: "string", description: "Product id from the catalog" },
        quantity: { type: "integer", description: "New quantity (0-20)" },
      },
      required: ["product_id", "quantity"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "view_cart",
    description: "Get the customer's current cart, total and saved delivery details.",
    input_schema: noInput,
    strict: true,
  },
  {
    name: "save_delivery_details",
    description: "Save the customer's delivery details once you have all of them.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string", description: "10-digit mobile number" },
        address: { type: "string", description: "House/flat, street, area, landmark" },
        city: { type: "string" },
        pincode: { type: "string", description: "6-digit Indian pincode" },
      },
      required: ["name", "phone", "address", "city", "pincode"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "confirm_order_summary",
    description: "Send the customer the full order summary with 'Place order' and 'Change' buttons. Call this before place_order.",
    input_schema: noInput,
    strict: true,
  },
  {
    name: "place_order",
    description: "Create the order and send the payment QR code. Only call after the customer has confirmed the summary.",
    input_schema: noInput,
    strict: true,
  },
  {
    name: "order_status",
    description: "Get the status of this customer's recent orders.",
    input_schema: noInput,
    strict: true,
  },
  {
    name: "talk_to_human",
    description: "Alert the Guro GPS team that this customer needs a person (complaint, question you can't answer, bulk/dealer enquiry, or they ask for a human).",
    input_schema: {
      type: "object",
      properties: { reason: { type: "string", description: "Short summary of what the customer needs" } },
      required: ["reason"],
      additionalProperties: false,
    },
    strict: true,
  },
];

function cartLines(customer) {
  const items = Object.entries(customer.cart)
    .map(([id, qty]) => ({ p: product(id), qty }))
    .filter((x) => x.p && x.qty > 0);
  const subtotal = items.reduce((s, x) => s + x.p.price * x.qty, 0);
  const delivery = items.length ? catalog.deliveryCharge || 0 : 0;
  return { items, subtotal, delivery, total: subtotal + delivery };
}

async function runTool(name, input, customer) {
  const to = customer.waId;
  switch (name) {
    case "show_products": {
      await wa.sendList(
        to,
        `Here are our products 👇 Tap one to know more or add it to your order.`,
        "View products",
        [{
          title: "GPS Trackers",
          rows: catalog.products.filter((p) => p.inStock).map((p) => ({
            id: `product:${p.id}`,
            title: p.name,
            description: `${rupees(p.price)} · incl. 12-month SIM + server`,
          })),
        }],
        config.businessName,
      );
      return "Product list sent to the customer. Don't repeat the full list in text.";
    }

    case "send_product_photo": {
      const ok = await sendProductCard(to, input.product_id);
      return ok ? "Photo card sent. Don't repeat its details." : `No photo for "${input.product_id}". Describe the product in text instead.`;
    }

    case "update_cart": {
      const p = product(input.product_id);
      if (!p) return `Unknown product_id "${input.product_id}". Valid ids: ${catalog.products.map((x) => x.id).join(", ")}`;
      if (!p.inStock && input.quantity > 0) return `${p.name} is out of stock.`;
      const qty = Math.max(0, Math.min(20, Math.floor(Number(input.quantity) || 0)));
      if (qty === 0) delete customer.cart[p.id];
      else customer.cart[p.id] = qty;
      saveCustomer();
      return describeCart(customer);
    }

    case "view_cart":
      return describeCart(customer);

    case "save_delivery_details": {
      const phone = String(input.phone).replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
      const pincode = String(input.pincode).replace(/\D/g, "");
      if (phone.length !== 10) return "Phone number must have 10 digits. Ask the customer again.";
      if (pincode.length !== 6) return "Pincode must have 6 digits. Ask the customer again.";
      customer.delivery = {
        name: input.name.trim(), phone, address: input.address.trim(), city: input.city.trim(), pincode,
      };
      saveCustomer();
      return `Saved: ${JSON.stringify(customer.delivery)}`;
    }

    case "confirm_order_summary": {
      const cart = cartLines(customer);
      if (!cart.items.length) return "Cart is empty - help the customer choose products first.";
      if (!customer.delivery) return "Delivery details missing - collect and save them first.";
      const d = customer.delivery;
      const text = [
        "🧾 *Your order*",
        ...cart.items.map((x) => `• ${x.p.name} × ${x.qty} = ${rupees(x.p.price * x.qty)}`),
        cart.delivery ? `• Delivery = ${rupees(cart.delivery)}` : "• Delivery = Free",
        `*Total: ${rupees(cart.total)}*`,
        "",
        `📍 ${d.name}, ${d.address}, ${d.city} - ${d.pincode}`,
        `📞 ${d.phone}`,
      ].join("\n");
      await wa.sendButtons(to, text, [
        { id: "order:place", title: "✅ Place order" },
        { id: "order:change", title: "✏️ Change" },
      ]);
      return "Summary with buttons sent. Wait for the customer to confirm; don't repeat the summary.";
    }

    case "place_order": {
      const cart = cartLines(customer);
      if (!cart.items.length) return "Cart is empty - nothing to order.";
      if (!customer.delivery) return "Delivery details missing - collect and save them first.";
      const items = cart.items.map((x) => ({ id: x.p.id, name: x.p.name, price: x.p.price, qty: x.qty }));
      if (cart.delivery) items.push({ id: "delivery", name: "Delivery", price: cart.delivery, qty: 1 });
      const order = createOrder({ waId: to, items, total: cart.total, delivery: customer.delivery });
      customer.cart = {};
      saveCustomer();
      syncOrderToSheet(order);
      await sendPaymentRequest(order);
      await notifyOwner(`🛒 *New order - waiting for payment*\n\n${orderSummary(order)}\n\nCustomer WhatsApp: +${to}`);
      return `Order ${order.id} created for ${rupees(order.total)}. The QR code and payment instructions were sent. Don't repeat them; just thank the customer briefly.`;
    }

    case "order_status": {
      const orders = ordersForCustomer(to).slice(0, 5);
      if (!orders.length) return "This customer has no orders yet.";
      return orders
        .map((o) => `${o.id} | ${new Date(o.createdAt).toDateString()} | ${rupees(o.total)} | ${STATUS_LABEL[o.status]}${o.note ? ` | note: ${o.note}` : ""}`)
        .join("\n");
    }

    case "talk_to_human": {
      await notifyOwner(
        `🙋 *Customer needs help*\nFrom: ${customer.profileName || ""} +${to}\nReason: ${input.reason}\n\nReply to them from the WhatsApp Business inbox.`,
      );
      return "Team alerted. Tell the customer a team member will reply soon.";
    }

    default:
      return `Unknown tool ${name}`;
  }
}

function describeCart(customer) {
  const cart = cartLines(customer);
  const lines = cart.items.length
    ? cart.items.map((x) => `${x.p.name} (${x.p.id}) × ${x.qty} = ${rupees(x.p.price * x.qty)}`)
    : ["(empty)"];
  return [
    "Cart:", ...lines,
    `Delivery: ${cart.delivery ? rupees(cart.delivery) : "free"}`,
    `Total: ${rupees(cart.total)}`,
    `Saved delivery details: ${customer.delivery ? JSON.stringify(customer.delivery) : "none"}`,
  ].join("\n");
}

const MAX_STEPS = 8;

/** Handle one customer message with Claude. userText is what the customer sent (or a [system] note). */
export async function replyWithAI(customer, userText) {
  const history = customer.history;
  const startLength = history.length;
  const prefix = history.length === 0 && customer.profileName ? `[WhatsApp name: ${customer.profileName}]\n` : "";
  history.push({ role: "user", content: prefix + userText });

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const response = await claude().beta.messages.create({
        model: config.claude.model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // if the main model declines, Anthropic retries on a recommended model
        output_config: { effort: config.claude.effort },
        cache_control: { type: "ephemeral" },
        system: systemPrompt(),
        tools,
        messages: history,
      });

      if (response.stop_reason === "refusal") {
        history.length = startLength; // drop this turn
        await wa.sendText(customer.waId, "Sorry, I can't help with that here. A team member will get back to you.");
        return;
      }

      // Keep the full content (incl. thinking blocks) so the conversation stays valid.
      history.push({ role: "assistant", content: response.content });
      saveCustomer();

      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text.trim())
        .filter(Boolean)
        .join("\n\n");
      if (text) await wa.sendText(customer.waId, text);

      if (response.stop_reason === "pause_turn") continue;
      if (response.stop_reason !== "tool_use") return;

      const results = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        let content;
        let isError = false;
        try {
          content = await runTool(block.name, block.input ?? {}, customer);
        } catch (err) {
          console.error(`Tool ${block.name} failed:`, err);
          content = `Tool failed: ${err.message}`;
          isError = true;
        }
        results.push({ type: "tool_result", tool_use_id: block.id, content, ...(isError ? { is_error: true } : {}) });
      }
      history.push({ role: "user", content: results });
      saveCustomer();
    }
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) console.error("Claude rate limit:", err.message);
    else if (err instanceof Anthropic.AuthenticationError) console.error("Claude auth failed - check ANTHROPIC_API_KEY");
    else if (err instanceof Anthropic.APIError) console.error(`Claude API error ${err.status}:`, err.message);
    else console.error("AI reply failed:", err);
    // Remove the half-finished turn so the next message starts clean.
    history.length = startLength;
    saveCustomer();
    await wa.sendText(
      customer.waId,
      "Sorry, I'm having a little trouble right now 🙏 Our team has been told and will reply soon.",
    ).catch(() => {});
    await notifyOwner(`⚠️ Bot could not reply to +${customer.waId}. Please reply to them manually.\nTheir message: ${userText.slice(0, 300)}`);
  }
}
