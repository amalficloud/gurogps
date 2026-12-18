import path from "node:path";

const env = process.env;

export const config = {
  businessName: env.BUSINESS_NAME || "Guro GPS",
  ownerPhone: (env.OWNER_PHONE || "").replace(/\D/g, ""),
  upiId: env.UPI_ID || "",
  supportHours: env.SUPPORT_HOURS || "",

  wa: {
    token: env.WHATSAPP_TOKEN || "",
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || "",
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || "",
    appSecret: env.WHATSAPP_APP_SECRET || "",
    apiVersion: env.WHATSAPP_API_VERSION || "v23.0",
    ownerAlertTemplate: env.OWNER_ALERT_TEMPLATE || "",
  },

  claude: {
    model: env.CLAUDE_MODEL || "claude-opus-5-5",
    effort: env.CLAUDE_EFFORT || "low",
  },

  sheets: {
    sheetId: env.GOOGLE_SHEET_ID || "",
    tab: env.GOOGLE_SHEET_TAB || "Orders",
    serviceAccountJson: env.GOOGLE_SERVICE_ACCOUNT_JSON || "",
  },

  admin: {
    user: env.ADMIN_USER || "admin",
    password: env.ADMIN_PASSWORD || "",
  },

  port: Number(env.PORT || 3000),
  qrPath: path.resolve(env.PAYMENT_QR_PATH || "public/payment-qr.jpg"),
  dataDir: path.resolve(env.DATA_DIR || "data"),
  dryRun: env.DRY_RUN === "true",
};

export function checkConfig() {
  const missing = [];
  if (!config.dryRun) {
    if (!config.wa.token) missing.push("WHATSAPP_TOKEN");
    if (!config.wa.phoneNumberId) missing.push("WHATSAPP_PHONE_NUMBER_ID");
    if (!config.wa.appSecret) missing.push("WHATSAPP_APP_SECRET");
  }
  if (!config.wa.verifyToken) missing.push("WHATSAPP_VERIFY_TOKEN");
  if (!config.ownerPhone) missing.push("OWNER_PHONE");
  if (!config.admin.password || config.admin.password === "change-me") {
    console.warn("⚠️  Set ADMIN_PASSWORD to something strong before going live.");
  }
  if (missing.length) {
    console.warn(`⚠️  Missing settings in .env: ${missing.join(", ")}`);
  }
}
