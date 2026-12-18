// WhatsApp Cloud API client (Meta Graph API).
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const GRAPH = `https://graph.facebook.com/${config.wa.apiVersion}`;

// In DRY_RUN mode every outgoing message is printed and kept here (used by scripts/simulate.js).
export const sentLog = [];

export class WhatsAppError extends Error {
  constructor(message, code, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

async function graph(pathPart, { method = "POST", body, form } = {}) {
  const res = await fetch(`${GRAPH}/${pathPart}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.wa.token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.error || {};
    throw new WhatsAppError(`WhatsApp API ${res.status}: ${e.message || "unknown error"}`, e.code, e);
  }
  return data;
}

async function send(to, payload) {
  const message = { messaging_product: "whatsapp", recipient_type: "individual", to, ...payload };
  if (config.dryRun) {
    sentLog.push(message);
    console.log(`\n📤 [to ${to}] ${describe(message)}`);
    return { messages: [{ id: `dry-${Date.now()}` }] };
  }
  return graph(`${config.wa.phoneNumberId}/messages`, { body: message });
}

function describe(m) {
  if (m.type === "text") return m.text.body;
  if (m.type === "image") return `[IMAGE ${m.image.id}] ${m.image.caption || ""}`;
  if (m.type === "template") return `[TEMPLATE ${m.template.name}]`;
  if (m.type === "interactive") {
    const i = m.interactive;
    if (i.type === "button")
      return `${i.body.text}\n   [buttons: ${i.action.buttons.map((b) => `${b.reply.title} (${b.reply.id})`).join(" | ")}]`;
    if (i.type === "list")
      return `${i.body.text}\n   [list: ${i.action.sections.flatMap((s) => s.rows.map((r) => `${r.title} (${r.id})`)).join(" | ")}]`;
  }
  return JSON.stringify(m);
}

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function sendText(to, body) {
  return send(to, { type: "text", text: { body: cut(body, 4096), preview_url: false } });
}

/** Up to 3 quick-reply buttons: [{id, title}] (title max 20 chars). */
export function sendButtons(to, body, buttons, header) {
  return send(to, {
    type: "interactive",
    interactive: {
      type: "button",
      ...(header ? { header: { type: "text", text: cut(header, 60) } } : {}),
      body: { text: cut(body, 1024) },
      action: {
        buttons: buttons.slice(0, 3).map((b) => ({
          type: "reply",
          reply: { id: b.id, title: cut(b.title, 20) },
        })),
      },
    },
  });
}

/** A list menu (max 10 rows in total). rows: [{id, title, description}] */
export function sendList(to, body, buttonLabel, sections, header) {
  return send(to, {
    type: "interactive",
    interactive: {
      type: "list",
      ...(header ? { header: { type: "text", text: cut(header, 60) } } : {}),
      body: { text: cut(body, 1024) },
      action: {
        button: cut(buttonLabel, 20),
        sections: sections.map((s) => ({
          title: cut(s.title, 24),
          rows: s.rows.slice(0, 10).map((r) => ({
            id: cut(r.id, 200),
            title: cut(r.title, 24),
            ...(r.description ? { description: cut(r.description, 72) } : {}),
          })),
        })),
      },
    },
  });
}

export function sendImage(to, mediaId, caption) {
  return send(to, { type: "image", image: { id: mediaId, ...(caption ? { caption: cut(caption, 1024) } : {}) } });
}

export function sendTemplate(to, name, bodyParams = [], lang = "en") {
  return send(to, {
    type: "template",
    template: {
      name,
      language: { code: lang },
      components: bodyParams.length
        ? [{ type: "body", parameters: bodyParams.map((t) => ({ type: "text", text: String(t) })) }]
        : [],
    },
  });
}

export async function markRead(messageId) {
  if (config.dryRun) return;
  try {
    await graph(`${config.wa.phoneNumberId}/messages`, {
      body: { messaging_product: "whatsapp", status: "read", message_id: messageId },
    });
  } catch {
    /* not important */
  }
}

/** Upload a local file and get a media id usable in sendImage. */
export async function uploadMedia(filePath, mimeType) {
  if (config.dryRun) return `dry-media-${path.basename(filePath)}`;
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimeType);
  form.append("file", new Blob([fs.readFileSync(filePath)], { type: mimeType }), path.basename(filePath));
  const data = await graph(`${config.wa.phoneNumberId}/media`, { form });
  return data.id;
}

/** Download media a customer sent us. Returns {buffer, mimeType}. */
export async function downloadMedia(mediaId) {
  if (config.dryRun) {
    // 1x1 PNG so the rest of the flow works in tests
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    return { buffer: png, mimeType: "image/png" };
  }
  const meta = await graph(mediaId, { method: "GET" });
  const res = await fetch(meta.url, { headers: { Authorization: `Bearer ${config.wa.token}` } });
  if (!res.ok) throw new WhatsAppError(`Media download failed: ${res.status}`);
  return { buffer: Buffer.from(await res.arrayBuffer()), mimeType: meta.mime_type || "image/jpeg" };
}

// Upload a local image once and reuse its media id (WhatsApp keeps media ~30 days; we refresh after 20).
const mediaCache = new Map(); // filePath -> { id, at, mtime }
export async function cachedMediaId(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const mtime = fs.statSync(filePath).mtimeMs;
  const hit = mediaCache.get(filePath);
  if (hit && hit.mtime === mtime && Date.now() - hit.at < 20 * 24 * 3600_000) return hit.id;
  const mime = /\.png$/i.test(filePath) ? "image/png" : "image/jpeg";
  const id = await uploadMedia(filePath, mime);
  mediaCache.set(filePath, { id, at: Date.now(), mtime });
  return id;
}
