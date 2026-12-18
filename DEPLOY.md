# Deploy checklist – Guro GPS WhatsApp bot

Do these in order. Total time: about 1–1.5 hours. Tick each box as you go.

---

## Step 1 – Claude API key (5 min)
- [ ] Go to **console.anthropic.com** → sign up / log in.
- [ ] **Settings → Billing**: add a payment method and some credit (start with $10–20).
- [ ] **Settings → Limits**: set a monthly spend limit (e.g. $20) so costs can never surprise you.
- [ ] **Settings → API keys → Create key** → name it `guro-gps-bot` → copy it somewhere safe (you'll paste it in Step 3). It starts with `sk-ant-`.

## Step 2 – Put the code on GitHub (10 min)
- [ ] Go to **github.com** → sign up / log in.
- [ ] Open **github.com/new**:
  - Repository name: `guro-gps-whatsapp-bot`
  - Choose **Private** (important: it contains your QR code)
  - Do **not** tick "Add a README"
  - Click **Create repository**
- [ ] Open the **Terminal** app on your Mac and run these two commands
      (replace `YOUR-GITHUB-NAME` with your GitHub username):

```bash
git -C ~/guro-gps-whatsapp-bot remote add origin https://github.com/YOUR-GITHUB-NAME/guro-gps-whatsapp-bot.git
```
```bash
git -C ~/guro-gps-whatsapp-bot push -u origin main
```
  When it asks for a password, GitHub needs a **token**, not your password:
  github.com → Settings → Developer settings → Personal access tokens → **Tokens (classic)** → Generate → tick **repo** → copy and paste it as the password.
  *(Easier alternative: install **GitHub Desktop**, choose File → Add Local Repository → pick the `guro-gps-whatsapp-bot` folder → Publish → keep "Private" ticked.)*

## Step 3 – Host it on Render (15 min)
- [ ] Go to **render.com** → **Sign up with GitHub** → allow Render to see the `gurogps` repo.
- [ ] The bot uses Render's **free** plan: no card needed. It sleeps after 15 minutes without messages (the first reply after that takes ~1 minute) and orders saved on the server reset on every redeploy, so set up the **Google Sheet** (README) to keep a permanent order record. To upgrade later: change `plan: free` to `plan: starter` in `render.yaml` and add a 1 GB disk with `DATA_DIR=/var/data`.
- [ ] Click **New + → Blueprint** → pick `gurogps` → Render reads `render.yaml` and shows the settings to fill:

| Setting | What to type |
|---|---|
| `OWNER_PHONE` | Your own WhatsApp number with 91, digits only, e.g. `919812345678` |
| `ADMIN_PASSWORD` | A strong password for the dashboard (write it down) |
| `ANTHROPIC_API_KEY` | The key from Step 1 |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` | Type `later` for now – you'll get these in Step 4 |
| `GOOGLE_SHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `OWNER_ALERT_TEMPLATE` | Leave empty / `later` (optional, see README) |

- [ ] Click **Apply**. Wait for the deploy to show **Live** (3–5 min).
- [ ] Copy your app's address at the top, e.g. `https://guro-gps-whatsapp-bot.onrender.com`. Open it – you should see *"Guro GPS WhatsApp bot is running ✅"*.
- [ ] In the service → **Environment**, find `WHATSAPP_VERIFY_TOKEN` (Render made a random one) → copy it for Step 5.

## Step 4 – WhatsApp Business (Meta) (30–45 min)
You need a phone number for the bot that is **not** active on the normal WhatsApp or WhatsApp Business app (if it is, delete that WhatsApp account from the phone first).

- [ ] Go to **business.facebook.com** → create a Business account for Guro GPS (if you don't have one).
- [ ] Go to **developers.facebook.com** → **My Apps → Create App** → type **Business** → name `Guro GPS Bot` → connect your Business account.
- [ ] In the app, add the product **WhatsApp** → **API Setup**:
  - [ ] **Add phone number** → enter the bot number → verify by SMS/call → set display name **Guro GPS**.
  - [ ] Copy the **Phone number ID** → this is `WHATSAPP_PHONE_NUMBER_ID`.
- [ ] Permanent token: **business.facebook.com → Settings → Users → System users → Add** (name `bot`, role Admin) → **Add assets** → your app (full control) and your WhatsApp account → **Generate new token** → pick your app → tick `whatsapp_business_messaging` and `whatsapp_business_management` → expiry **Never** → copy → this is `WHATSAPP_TOKEN`.
- [ ] In the app: **App settings → Basic → App secret → Show** → copy → this is `WHATSAPP_APP_SECRET`.
- [ ] **WhatsApp Manager → Payment settings**: add a payment method (Meta bills conversations).
- [ ] Profile: WhatsApp Manager → your number → **Profile** → upload `brand/whatsapp-profile.png`, add description, address, hours.
- [ ] Back on **Render → Environment**: replace the three `later` values with the real ones → **Save changes** (Render restarts the bot automatically).

## Step 5 – Connect WhatsApp to the bot (5 min)
- [ ] developers.facebook.com → your app → **WhatsApp → Configuration → Webhook → Edit**:
  - Callback URL: `https://YOUR-APP.onrender.com/webhook`
  - Verify token: the `WHATSAPP_VERIFY_TOKEN` from Render
  - Click **Verify and save** (must succeed – if not, check the URL ends in `/webhook`).
- [ ] Under **Webhook fields**, find **messages** → **Subscribe**.
- [ ] App top bar: switch the app from **Development** to **Live** mode (needs a privacy policy URL – any simple page works).

## Step 6 – Test it (10 min)
- [ ] From your own phone, send **`pending`** to the bot number → you should get *"No orders need action right now"* (this also opens your 24-hour owner-alert window).
- [ ] From another phone (a friend/family), send **"Hi, I need a GPS for my car"** → the bot replies and sends the product list → tap a product → the card image arrives.
- [ ] Go through a full order: give an address → tap **Place order** → QR arrives → for the test, send any screenshot instead of paying → you get **Confirm / Reject** buttons → tap **Confirm** → the customer gets "Payment confirmed".
- [ ] Open `https://YOUR-APP.onrender.com/admin/` on your phone → log in (`admin` + your ADMIN_PASSWORD) → the test order is there → mark it **Cancelled** to clean up.
- [ ] On your phone's browser: **Share → Add to Home Screen** so the dashboard is one tap away.

## If something doesn't work
- Render → your service → **Logs** shows every error in plain words (e.g. "Claude auth failed", "WhatsApp API 401").
- No reply at all → webhook not verified / `messages` not subscribed / wrong `WHATSAPP_APP_SECRET` (logs show `401`).
- Owner alerts missing → send `pending` from your phone once a day, or set up `OWNER_ALERT_TEMPLATE` (see README).
