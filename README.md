# FitSense AI 🏋️

India's AI-powered gym coach & gym management platform.

## Features

**Platform admin (you)** — `#/admin`
- Create gyms, hand out the owner login, reset owner PINs, suspend / activate gyms, see members and revenue per gym

**Gym owner** — `#/owner` (gym code + PIN; sees only their own gym)
- Dashboard: members, revenue, pending fees, expiring memberships, leads, activity
- Adds members and gives them a login (Member ID + PIN) with one tap on WhatsApp
- Gym Entry: QR scanner and face recognition, attendance
- Fees with **Razorpay payment links** (their own account), **WhatsApp auto-reminders** (their own number)
- Announcements / offers for members, plans and prices, "about the gym" text for the chatbot

**Member** — main address (gym code + Member ID + PIN)
- Membership status, days left, **Pay Now** (Razorpay), entry QR, attendance
- AI workout plan, Indian diet plan, squat form checker, rep counter, AI chatbot, gym announcements

**Visitor** — `#/join/GYM-CODE`
- The gym's plans and an AI sales chatbot in English and Hindi; leads go to that gym's owner

## Tech stack
React (frontend) · FastAPI (backend) · SQLite · MediaPipe · face-api.js · jsQR / qrcode.react · Groq API · Razorpay · WhatsApp Cloud API

## Project structure
```
fitsense-ai/
├── start.bat                 # starts backend + frontend
├── setup-face-models.bat     # downloads face models (once)
├── DEPLOY.md                 # onboarding gyms, going online, Razorpay, WhatsApp
├── frontend/                 # React app, localhost:3000
│   ├── .env.example          # REACT_APP_API_URL for online hosting
│   └── src/ (App router, AdminPortal, OwnerPortal, MemberPortal, JoinPage, SettingsPanel, ...)
└── backend/                  # FastAPI, localhost:8000
    ├── main.py               # all endpoints + database + integrations
    ├── requirements.txt, Dockerfile
    ├── .env.example          # copy to .env and fill in (never commit .env)
    └── fitsense.db           # created automatically (never commit)
```

## Setup (first time)
```bash
python -m venv .venv
.venv\Scripts\activate
cd backend
pip install -r requirements.txt
```
Create `backend/.env` (see `.env.example`) with at least `GROQ_API_KEY=...`.
```bash
cd frontend
npm install
npm install jsqr
```
Face models (once, needs internet): `.\setup-face-models.bat`

## Running every day
Run `.\start.bat` in the root folder (two windows open, keep both running), or manually:
```bash
cd backend
..\.venv\Scripts\python.exe -m uvicorn main:app --reload
```
```bash
cd frontend
npm start
```

## Logins and PINs

- **Admin PIN:** the first time you open `#/admin` it asks you to create one. On an online server set `SUPERADMIN_PIN` instead.
- **Owner PIN:** created by you when you add the gym (shown once). The owner must change it on first login. Lost? Admin > **Reset owner PIN**.
- **Member PIN:** created when the owner adds the member (shown once). Lost? Owner > Members > **Reset PIN**.
- 5 wrong attempts lock the login for a while. Everyone is logged out when the backend restarts.
- **Upgrading from the old single-gym version?** See DEPLOY.md: your data becomes gym code `main`, with the same owner PIN.

## Backup
All data is in `backend\fitsense.db`. Copy it somewhere safe regularly.

## Payments and reminders
Optional, and set per gym by each owner in **Settings** (not in `.env`). Step-by-step (Razorpay keys and webhook, WhatsApp templates, hosting online, adding gyms) is in **DEPLOY.md**.

## Troubleshooting
| Problem | Fix |
|---|---|
| `Failed to fetch` / "Cannot connect to the backend" | The backend window is closed. Run `start.bat` or start the backend again |
| Chatbot / plans always show the default | Look for `GROQ ERROR` in the backend window: wrong `GROQ_API_KEY` or a retired model (edit `MODEL` in `backend/main.py`) |
| `ModuleNotFoundError` | Activate `.venv` and `pip install -r backend/requirements.txt` |
| Port already in use | An old server is running; close it or stop the processes on ports 8000 / 3000 |
| `npm error enoent ... package.json` | Wrong folder — `cd frontend` first |
| Face Entry shows "Models Not Loaded" | Run `.\setup-face-models.bat`; `frontend/public/models` needs 7 files |
| Camera does not open | Allow camera permission; close other apps/tabs using it; online sites need https |
| QR not scanning | Hold 20–30 cm away, raise screen brightness. Old QRs from before the security update no longer work |
| Face not recognised | Register again from 3 angles in good light |
| `Can't resolve 'fs'` warning | Harmless (face-api.js) |
| Razorpay "Get Payment Link" / "Pay Now" button missing | The gym owner has not saved Razorpay keys in Settings |
| WhatsApp shows FAILED in the reminder log | The log shows Meta's reason: usually template not approved/name mismatch, or the number is not allowed in test mode |

## API
**Public:** `GET /health`, `GET /public/gym/{code}`, `POST /sales-agent` (needs `gym` code; optional `lang` en/hi), `POST /auth/login` (owner), `POST /member/login`, `POST /admin/login|setup`, `POST /razorpay/webhook/{gym-code}` (signature verified)

**Logged in (header `X-Auth-Token`):**
- *Admin:* `/admin/gyms` (list/create/patch), `/admin/gyms/{id}/reset-owner-pin`
- *Owner (own gym only):* `/members`, `/members/{id}/pay|reset-pin|payment-link|entry|face`, `/entry/qr`, `/leads`, `/stats`, `/activity`, `/attendance`, `/faces`, `/gym/settings`, `/announcements`, `/payment-links`, `/integrations/status`, `/reminders/preview|run|log`
- *Member (own data only):* `/auth/me`, `/me/attendance`, `/me/payment-link`, `/me/payment-link/refresh`, `/member/change-pin`, `/announcements`
- *Owner or member:* `/workout-plan`, `/diet-plan`, `/analyze-pose`, `/count-rep`

## Roadmap
- [x] AI form checker, workout and diet plans, rep counter
- [x] QR + face-recognition entry
- [x] Owner dashboard with real database and PIN login
- [x] AI sales chatbot (English + Hindi) with lead capture
- [x] WhatsApp auto-reminders
- [x] Razorpay payment links
- [x] Online-deploy ready (Docker, env config)
- [x] Multi-gym platform: admin, owner and member portals
- [ ] Subscription billing for gyms

## Developer
Built by Aayush Jhinjhal — [GitHub](https://github.com/Aayushjhinjha)


## Subscriptions, install and privacy (new)
- **Gym subscriptions:** admin portal > gym > Billing (free / paid, trial, mark paid, payment link). See DEPLOY.md.
- **Install as app (PWA):** works on the online https site, free.
- **Legal pages:** `privacy.html`, `terms.html`, `delete-account.html` in `frontend/public` - fill the `[PLACEHOLDERS]` first.
- **Account deletion:** members delete themselves in the app; admin can delete a whole gym.

## Security hardening (Dec 2026)
Owner/admin passwords (8+ chars), encrypted gym keys, database sessions, IP + progressive lockouts, security headers, security log, daily backups with download, face-data consent, production-mode checks. Details and checklist: DEPLOY.md > Security. Install the new package once: `pip install cryptography`.
