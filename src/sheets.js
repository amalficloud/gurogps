// Mirrors every order into a Google Sheet (one row per order, updated when status changes).
import { google } from "googleapis";
import { config } from "./config.js";
import { STATUS_LABEL } from "./store.js";

const HEADERS = [
  "Order ID", "Created", "Status", "Customer Name", "WhatsApp", "Phone",
  "Address", "City", "Pincode", "Items", "Total (₹)", "Note", "Last Updated",
];

let sheetsApi = null;
function api() {
  if (!config.sheets.sheetId || !config.sheets.serviceAccountJson) return null;
  if (!sheetsApi) {
    const creds = JSON.parse(config.sheets.serviceAccountJson);
    const auth = new google.auth.GoogleAuth({
      credentials: creds,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    sheetsApi = google.sheets({ version: "v4", auth });
  }
  return sheetsApi;
}

function toRow(o) {
  const d = o.delivery || {};
  const ist = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  return [
    o.id, ist(o.createdAt), STATUS_LABEL[o.status] || o.status, d.name || "", `+${o.waId}`,
    d.phone || "", d.address || "", d.city || "", d.pincode || "",
    o.items.map((i) => `${i.name} x${i.qty}`).join(", "), o.total, o.note || "", ist(o.updatedAt),
  ];
}

let queue = Promise.resolve();

/** Insert or update the order's row. Never throws (logs instead). */
export function syncOrderToSheet(order) {
  const sheets = api();
  if (!sheets) return Promise.resolve();
  const snapshot = structuredClone(order);
  // Run one after another so two updates for the same order never race.
  queue = queue.then(() => upsert(sheets, snapshot)).catch((err) =>
    console.error(`Google Sheet sync failed for ${snapshot.id}:`, err.message),
  );
  return queue;
}

async function upsert(sheets, order) {
  const { sheetId, tab } = config.sheets;
  const colA = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${tab}!A:A` });
  const ids = (colA.data.values || []).map((r) => r[0]);

  if (ids.length === 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId, range: `${tab}!A1`, valueInputOption: "RAW",
      requestBody: { values: [HEADERS] },
    });
    ids.push(HEADERS[0]);
  }

  const rowIndex = ids.indexOf(order.id);
  if (rowIndex === -1) {
    await sheets.spreadsheets.values.append({
      spreadsheetId: sheetId, range: `${tab}!A:M`, valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS", requestBody: { values: [toRow(order)] },
    });
  } else {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId, range: `${tab}!A${rowIndex + 1}:M${rowIndex + 1}`,
      valueInputOption: "RAW", requestBody: { values: [toRow(order)] },
    });
  }
}
