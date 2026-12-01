# Running FitSense AI as a multi-gym platform

## Who uses what (one website, three logins)

| Who | Address | Login |
|---|---|---|
| **You (platform admin)** | `https://YOUR-SITE/#/admin` | Admin PIN |
| **Gym owner** | `https://YOUR-SITE/#/owner` | Gym code + owner PIN |
| **Member** | `https://YOUR-SITE/` | Gym code + Member ID + PIN |
| **Visitor** (not a member yet) | `https://YOUR-SITE/#/join/GYM-CODE` | none (AI chatbot, leads go to that gym) |

Owners never see other gyms, and members never see owner screens. Everything is separated per gym in the database and checked on the server.

## Adding a new client gym (takes 1 minute)

1. Open `#/admin`, log in, press **+ New Gym**. Enter the gym name (and owner phone if you want to send details on WhatsApp).
2. You get the **gym code** and a one-time **owner PIN**. Press *Send on WhatsApp* or *Copy login details* and give them to the owner. (If they lose it: **Reset owner PIN**.)
3. The owner logs in at `#/owner`, changes the PIN, then in **Settings** sets plans/prices, "about the gym" text for the chatbot, and (optionally) their own Razorpay and WhatsApp keys.
4. The owner adds members: each new member gets a **Member ID** (M001, M002...) and a **PIN**, shown once, with a *Send on WhatsApp* button. Members log in at the main address.
5. Give the owner the visitor link `#/join/GYM-CODE` for Instagram / posters. Chatbot leads go straight to their Leads tab.

To stop a gym (for example, unpaid subscription) press **Suspend**: its owner and members are logged out immediately. **Activate** brings them back. Nothing is deleted.

## Upgrading from the single-gym version

Your old data is moved automatically on the first start: it becomes the gym with code **main** and keeps its owner PIN, so log in at `#/owner` with gym code `main` and your old PIN. Existing members keep their IDs (M001...) and QR codes. They have no PIN yet: owner > Members > **Create PIN** for each, then send it to them.
Razorpay/WhatsApp keys that were in `.env` are copied into that gym once (afterwards they are managed in Settings). The old webhook address still works for gym `main`.

## Put the app online

**Backend (Render, Railway, Fly.io — anything that runs Docker)**
1. Push the project to GitHub (`.env` and `*.db` must stay out of git).
2. New *Web Service*, root directory `backend`, runtime **Docker**.
3. Add a **persistent disk** mounted at `/data` (otherwise the database is erased on every restart).
4. Environment variables: `GROQ_API_KEY`, `SUPERADMIN_PIN` (your admin password), `ALLOWED_ORIGINS=https://YOUR-FRONTEND-URL`, `FITSENSE_DB_PATH=/data/fitsense.db`.
5. Open `https://YOUR-BACKEND/health`: it should answer `{"status":"ok"}`.

**Frontend (Vercel, Netlify)**
1. Root directory `frontend`, build command `npm run build`, output `build`.
2. Environment variable `REACT_APP_API_URL=https://YOUR-BACKEND` (set before building).
3. Camera features (QR, face, form checker) only work on **https**, which these hosts provide.
4. The face models in `frontend/public/models` must be committed to git (or run `setup-face-models.bat` before building).

**Back up** the database file (`/data/fitsense.db`) regularly: it holds every gym.

## Razorpay (each gym uses its own account)

The money goes straight to the gym owner's Razorpay account; you never handle it.
1. Owner: Razorpay Dashboard > API Keys > generate **Test** keys first. Put Key ID and Key secret in **Settings > Online payments**.
2. Members with pending fees now see **Pay Now** in their app, and the owner sees **Get Payment Link** in Fees.
3. Automatic confirmation (recommended online): in the Razorpay Dashboard > Webhooks add the URL shown in Settings (`https://YOUR-BACKEND/razorpay/webhook/GYM-CODE`), tick `payment_link.paid`, and put the same secret in **Webhook secret**. The membership then renews by itself.
   Without a webhook (e.g. on your own PC), members and owners can press **check payment status**.

## WhatsApp reminders (each gym uses its own WhatsApp Business account)

1. Owner: developers.facebook.com > create an app > add *WhatsApp* > note the **Phone number ID** and create a permanent **access token**.
2. In WhatsApp Manager create two **Utility** templates (language English) and wait for approval:

   `membership_expiring` — Hello {{1}}, your membership at {{2}} expires on {{3}}. To renew, pay online or visit {{4}}.

   `membership_expired` — Hello {{1}}, your membership at {{2}} expired on {{3}}. To renew, pay online or visit {{4}}.

3. Put the token and phone number ID in **Settings > WhatsApp reminders** (template names can be changed there too).
4. Owner > Dashboard > **reminders** shows who is due, with **Preview only** (safe) and **Send WhatsApp reminders now**. Every day after `REMINDER_HOUR` (default 10:00) the server sends reminders automatically for every gym that has WhatsApp connected. Each member gets one message per expiry date.
5. In Meta's test mode, messages only reach numbers you verified.

## Charging gyms a subscription (your revenue)
1. Admin portal (`#/admin`) > pick a gym > **Billing** > Plan: *Paid subscription*, set fee, period (days) and free trial days > Save.
2. States: **Active** > **Payment due** (still works, banner shown, grace of `BILLING_GRACE_DAYS` days) > **Expired** (owner sees only the pay screen, members see "service paused"). Data is never deleted by expiry.
3. Collect money: **Mark paid** (cash/UPI) or **Create payment link** (needs your Razorpay keys below). The owner can also pay from Owner > Settings.
4. Online payments: set `PLATFORM_RAZORPAY_KEY_ID`, `PLATFORM_RAZORPAY_KEY_SECRET`, `PLATFORM_RAZORPAY_WEBHOOK_SECRET` on the server. In Razorpay Dashboard > Webhooks add `https://YOUR-BACKEND/razorpay/platform-webhook` with event `payment_link.paid` and the same secret. Even without the webhook, "Check payment" works.

## Install as an app (PWA) and legal pages
- On the https site, Chrome/Edge show **Install app** (Android also "Add to Home screen"). iPhone: Share > Add to Home Screen. This is free; no store needed.
- Before going live, open `frontend/public/privacy.html`, `terms.html`, `delete-account.html` and replace `[COMPANY NAME]`, `[CONTACT EMAIL]`, `[DATE]`. They are templates, not legal advice. Stores later need these URLs.

## Deleting data
- Members: Member portal > Delete my account (needs PIN). Owners can remove members. Admin: **Delete gym** (type the gym code). Payment/attendance rows are kept without the person's name.

## Security (read before going online)

### What the app does for you
- Owner and admin logins use a **password** (8+ characters, letters and numbers). Members keep a 4 to 8 digit PIN. Everything is stored only as salted hashes.
- Wrong logins lock the account for longer each time (1 min, 2 min, 4 min ... up to 1 hour) and also lock the **IP address** after 15 wrong tries.
- Logins are kept in the database, so a restart does not log everyone out. Only a hash of each login token is stored.
- Gym Razorpay/WhatsApp keys are **encrypted** in the database (Fernet). The key is `FITSENSE_SECRET_KEY` (or, locally, a file `secret.key` next to the database).
- Security headers on every response, request size limit, API docs pages hidden in production.
- **Security log** (Admin portal > Security and backups): logins, failed logins, gym created/suspended/deleted, password resets, key changes, backups. Kept 180 days.
- **Daily automatic backup** of the database (last 14 kept in a `backups` folder next to the database). The encryption key is not inside a backup.
- Face data is saved only after the owner confirms the member agreed (consent checkbox), and only as numbers, never a photo.

### Production mode (online servers)
Set `FITSENSE_ENV=production`. The server then **refuses to start** unless:
- `SUPERADMIN_PIN` is set (8+ characters, use letters + numbers)
- `ALLOWED_ORIGINS` lists your website address (not `*`)
- `FITSENSE_SECRET_KEY` is set. Create one with: `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and store it safely (password manager). **If you lose it, saved gym keys cannot be read; owners would have to enter them again.**

Render environment variables for the backend: `FITSENSE_ENV=production`, `SUPERADMIN_PIN`, `ALLOWED_ORIGINS`, `FITSENSE_SECRET_KEY`, `FITSENSE_DB_PATH=/data/fitsense.db`, `GROQ_API_KEY`. (`TRUST_PROXY` is on automatically in production so each user's real IP is used for lockouts.)

### Your checklist
1. Use HTTPS only (Render and Vercel give it automatically).
2. Download a backup from the Admin portal every week and keep it outside the server (cloud drive). Test restoring it once.
3. Never put keys or `.env` in git. Rotate a key immediately if it ever leaks.
4. Update packages every month: `pip install -U -r backend/requirements.txt`, then run the tests.
5. Check the Security log for "FAILED" lines now and then.
6. Frontend (Vercel): `frontend/vercel.json` adds security headers; keep it in the repo.
7. Before taking real customers: have someone you trust try to break the app (a basic penetration test), and fill in the legal pages with your real company details. If you store member data of many people, read India's DPDP Act 2023 obligations (consent, deletion, breach notice).

### Known limits (honest list)
- SQLite is one file on one server. Fine for a few dozen gyms; move to PostgreSQL when you grow.
- Lockout counters are kept in memory (they reset when the server restarts). One server only.
- The build tools of the React app (react-scripts) have known warnings from `npm audit`; they do not ship to users' browsers. Plan a move to Vite later.
- No two-factor login yet. The admin password is the key to everything: make it long and unique.
