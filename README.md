# Guro GPS – WhatsApp Ordering Bot

Customers chat on WhatsApp (English / Hindi / Hinglish / Punjabi). An AI assistant answers questions, shows products, takes the address and places the order. Payment is by your UPI QR code, and **you** confirm each payment.

## How an order works

1. The customer messages your WhatsApp Business number.
2. The AI replies, sends a tappable product list, and fills the cart.
3. The AI collects name, phone, address, city and pincode, then shows a summary with **✅ Place order / ✏️ Change** buttons.
4. The customer taps Place order. The order is created (for example `GG-261218-0001`) and the bot sends **your QR code** with the amount.
   - You get a WhatsApp alert: *New order – waiting for payment*.
   - A row is added to your Google Sheet.
5. The customer pays and **sends the payment screenshot**.
   - The customer gets: *"We received your screenshot, confirmation shortly."*
   - You get the screenshot plus **✅ Confirm / ❌ Reject** buttons.
6. You check your bank or UPI app and tap **Confirm**. The customer gets *"✅ Payment confirmed!"* (If you tap Reject, they're asked to send the right screenshot.)
7. On the dashboard, click **📦 Mark shipped** and add the tracking number. The customer gets it on WhatsApp.

The bot can **never** confirm a payment by itself. Only you can, by tapping Confirm or using the dashboard.

---

## Setup (about 1 hour, one time)

### 1. Things you need
- A phone number for the bot that is **not** already on the WhatsApp app (or delete WhatsApp from it first).
- A Meta Business account (business.facebook.com).
- A Claude API key or Console sign-in (console.anthropic.com).
- Your UPI QR code image.

### 2. Add your products and QR
- Edit `src/catalog.json`: replace the **sample** products, prices and FAQs with real Guro GPS ones. Changes load automatically.
- Your QR is saved as `public/payment-qr.jpg` (replace it to change the QR).

### 3. Create the WhatsApp Cloud API app
1. Go to developers.facebook.com, then **My Apps → Create App → Business**, then add the **WhatsApp** product.
2. Under **WhatsApp → API Setup**, add your business phone number and verify it.
3. Copy the **Phone number ID** into `WHATSAPP_PHONE_NUMBER_ID`.
4. Create a **permanent token**: Business Settings → System Users → Add (Admin) → Generate token with `whatsapp_business_messaging` and `whatsapp_business_management`. Put it in `WHATSAPP_TOKEN`. (The 24-hour test token stops working the next day.)
5. Under **App Settings → Basic**, copy the **App secret** into `WHATSAPP_APP_SECRET`.
6. Add a payment method in WhatsApp Manager. Meta charges per conversation; replies inside 24 hours of a customer message are free or very cheap.

### 4. Configure
```bash
cp .env.example .env
```
Fill in `.env`: `OWNER_PHONE` (your number with 91, for example `919812345678`), the WhatsApp values, `ANTHROPIC_API_KEY`, and a strong `ADMIN_PASSWORD`.

### 5. Deploy (Render.com, the easiest option)
1. Put this folder on GitHub, then on Render create **New → Web Service** from the repo.
2. Build command: `npm install`. Start command: `npm start`.
3. Add every `.env` value under **Environment**.
4. Add a **Disk** (1 GB) mounted at `/var/data` and set `DATA_DIR=/var/data`. Without a disk, orders are lost on each redeploy. The Google Sheet keeps a copy either way.
5. Use a paid instance (about $7 a month). Free instances sleep, and WhatsApp messages get delayed.

Railway, a VPS, or any Node.js 20+ host also works.

### 6. Connect the webhook
In the Meta app, open **WhatsApp → Configuration → Webhook → Edit**:
- Callback URL: `https://YOUR-APP.onrender.com/webhook`
- Verify token: the same value as `WHATSAPP_VERIFY_TOKEN`
- Click **Verify and save**, then under Webhook fields **subscribe to `messages`**.

Send "hi" to your business number from another phone. The bot should reply.

### 7. Google Sheet (optional)
1. Go to console.cloud.google.com, create a project, and enable the **Google Sheets API**.
2. Under **IAM → Service Accounts**, create one, then go to **Keys → Add key → JSON**.
3. Paste the whole JSON file **on one line** into `GOOGLE_SERVICE_ACCOUNT_JSON`.
4. Create a Google Sheet with a tab named `Orders` and **share it** (Editor) with the service account's `client_email`.
5. Put the sheet ID from its URL into `GOOGLE_SHEET_ID`.

### 8. Dashboard
Open `https://YOUR-APP.onrender.com/admin/` and log in with `ADMIN_USER` / `ADMIN_PASSWORD`. From here you can confirm or reject payments, view screenshots, mark orders shipped or delivered, and cancel orders. The page refreshes every minute.

---

## ⚠️ Important: owner alerts and WhatsApp's 24-hour rule

WhatsApp only lets a business send free-form messages to someone who messaged it in the **last 24 hours**. That includes you, the owner.

- **Easy fix:** send `pending` from your phone to the business number every morning. The bot replies with orders that need action, and alerts work for the next 24 hours.
- **Permanent fix:** in WhatsApp Manager, create a **Utility template** named for example `new_order_alert`, with body `Guro GPS alert: {{1}}`. After Meta approves it, set `OWNER_ALERT_TEMPLATE=new_order_alert`. The bot uses it automatically when the 24-hour window has closed. Template alerts can't carry Confirm/Reject buttons, so confirm those orders from the dashboard.

Customers are rarely affected, because they always message first. If a customer goes quiet for more than 24 hours, though, the "shipped" message can fail. The dashboard tells you when that happens, so you can message them by phone or with a template.

---

## Owner commands (send them from `OWNER_PHONE`)
| Message | What happens |
|---|---|
| `pending` | Lists orders waiting for payment check or shipping |
| Tap ✅ Confirm / ❌ Reject | Confirms or rejects that payment and tells the customer |

## Test it locally without WhatsApp
```bash
npm install
DRY_RUN=true DATA_DIR=/tmp/gg-test npm run simulate
```
This runs a full fake order (chat → QR → screenshot → confirm → ship) and prints every message the bot would send.

## Costs (approximate)
- **Claude:** `CLAUDE_MODEL=claude-opus-5-5` with `CLAUDE_EFFORT=low`. Expect a few rupees per full order conversation. Set a monthly limit in the Claude Console.
- **WhatsApp:** Meta's per-conversation price for India.
- **Hosting:** about $7 a month on Render.

## Files
| File | Purpose |
|---|---|
| `src/catalog.json` | **Your products, prices, FAQs**: edit this |
| `src/ai.js` | AI assistant: instructions + tools (cart, address, place order) |
| `src/orders.js` | QR payment, screenshot, owner Confirm/Reject, customer status messages |
| `src/server.js` | WhatsApp webhook |
| `src/admin.js` | Dashboard |
| `src/sheets.js` | Google Sheet sync |
| `src/whatsapp.js` | WhatsApp Cloud API calls |

## Product picture cards
`public/products/*.png` are the cards the bot sends when a customer taps a product (or asks for a photo).
To change a card's text, price or drawing, edit `scripts/cards/card.html`, then run:
```bash
./scripts/cards/render.sh
```
(Needs Google Chrome. Keep prices in `src/catalog.json` and on the cards the same.)
To use a real product photo instead, replace the PNG file with your photo (same file name).

## Brand system
Colors, fonts and style rules come from `design-system/guro-gps/MASTER.md` (generated with UI/UX Pro Max):
dark navy `#0F172A`, brand orange `#EA580C` / `#F97316`, action green `#059669`, fonts **Outfit** (headings) + **Rubik** (text).
The fonts are bundled in `scripts/cards/fonts/` so cards render the same on any computer.

## Logo
Files are in `brand/`:
| File | Use |
|---|---|
| `logo-horizontal.svg` / `.png` | Main logo on white or light backgrounds |
| `logo-horizontal-white.svg` / `.png` | On dark backgrounds |
| `logo-stacked*.svg` / `.png` | Square spaces (stickers, box labels, social posts) |
| `logo-mark.svg` / `.png` | Icon only (favicon, app icon, watermark) |
| `whatsapp-profile.png` | Upload as the WhatsApp Business profile picture |

SVG files scale to any size (printing, signboards). To change the logo, edit `brand/build-logo.py`,
then run `python brand/build-logo.py` (needs `pip install fonttools brotli`) and `./brand/render-logo.sh`.
