from fastapi import FastAPI, File, UploadFile, Request
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
import cv2
import mediapipe as mp
from groq import Groq
from dotenv import load_dotenv
import os
import re
import json
import hmac
import time
import secrets
import hashlib
import sqlite3
import base64
import threading
import httpx
from datetime import date, datetime, timedelta
from fastapi import HTTPException, Depends, Header

load_dotenv()
client = Groq(api_key=os.getenv("GROQ_API_KEY"))

# Change the Groq model name here only (if a model is retired, edit this line)
MODEL = "openai/gpt-oss-120b"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
POSE_MODEL_PATH = os.path.join(BASE_DIR, "pose_landmarker.task")

IS_PROD = os.getenv("FITSENSE_ENV", "").strip().lower() == "production"
_tp = os.getenv("TRUST_PROXY")
# Online (production) servers sit behind a proxy (Render), so its X-Forwarded-For is trusted by default. Set TRUST_PROXY=0 to turn off.
TRUST_PROXY = IS_PROD if _tp is None else _tp.strip().lower() in ("1", "true", "yes")
MAX_BODY_BYTES = int(os.getenv("MAX_BODY_MB", "12")) * 1024 * 1024

# Online (production) mode hides the API docs pages
app = FastAPI(docs_url=None if IS_PROD else "/docs", redoc_url=None, openapi_url=None if IS_PROD else "/openapi.json")

# Comma-separated list of allowed frontend origins, e.g. "https://myapp.vercel.app,http://localhost:3000".
# Default "*" is fine for local use; set it when you deploy online.
ALLOWED_ORIGINS = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def security_middleware(request: Request, call_next):
    """Rejects huge uploads and adds standard protective headers to every response."""
    try:
        if int(request.headers.get("content-length") or 0) > MAX_BODY_BYTES:
            from fastapi.responses import JSONResponse
            return JSONResponse({"detail": "Request too large"}, status_code=413)
    except ValueError:
        pass
    resp = await call_next(request)
    h = resp.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "no-referrer"
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    h["Cache-Control"] = "no-store"
    if IS_PROD or request.headers.get("x-forwarded-proto") == "https":
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if request.url.path not in ("/docs", "/redoc", "/openapi.json"):
        h["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    return resp


def calculate_angle(a, b, c):
    a = np.array(a)
    b = np.array(b)
    c = np.array(c)
    radians = np.arctan2(c[1]-b[1], c[0]-b[0]) - \
              np.arctan2(a[1]-b[1], a[0]-b[0])
    angle = np.abs(radians * 180.0 / np.pi)
    if angle > 180.0:
        angle = 360 - angle
    return angle


# =====================================================================
#  MULTI-GYM CORE: database, sessions and roles
#  Roles:  admin (platform owner)  |  owner (one gym)  |  member (one gym)
#  Every gym's data is separated by gym_id; a session only ever sees its own gym.
# =====================================================================
DB_PATH = os.getenv("FITSENSE_DB_PATH") or os.path.join(BASE_DIR, "fitsense.db")
os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)

DEFAULT_PLANS = {
    "Monthly": {"days": 30, "amount": 1500},
    "Quarterly": {"days": 90, "amount": 3500},
    "Half Yearly": {"days": 180, "amount": 6000},
    "Annual": {"days": 365, "amount": 10000},
}
DEFAULT_INFO = "Timing: 5 AM to 11 PM, 7 days a week\nFacilities: Weights, Cardio, Yoga, Personal Training, Locker Room\nFree trial: 1 day free trial available"

GYM_NAME = os.getenv("GYM_NAME", "FitSense AI Gym")
RAZORPAY_API = "https://api.razorpay.com/v1"
WHATSAPP_API_VERSION = os.getenv("WHATSAPP_API_VERSION", "v21.0")
DEFAULT_TEMPLATE_EXPIRING = os.getenv("WHATSAPP_TEMPLATE_EXPIRING", "membership_expiring")
DEFAULT_TEMPLATE_EXPIRED = os.getenv("WHATSAPP_TEMPLATE_EXPIRED", "membership_expired")
DEFAULT_TEMPLATE_LANG = os.getenv("WHATSAPP_TEMPLATE_LANG", "en")
REMINDER_DAYS_BEFORE = int(os.getenv("REMINDER_DAYS_BEFORE", "3"))
REMINDER_HOUR = int(os.getenv("REMINDER_HOUR", "10"))          # local server time, 0-23
REMINDERS_AUTO = os.getenv("REMINDERS_AUTO", "1") not in ("0", "false", "False", "")
SUPERADMIN_PIN = os.getenv("SUPERADMIN_PIN", "")                # set this on an online server
# Your own Razorpay account, used to collect SUBSCRIPTION fees from gyms (gyms' member fees use the gyms' own keys)
PLATFORM_RZP_KEY_ID = os.getenv("PLATFORM_RAZORPAY_KEY_ID", "")
PLATFORM_RZP_KEY_SECRET = os.getenv("PLATFORM_RAZORPAY_KEY_SECRET", "")
PLATFORM_RZP_WEBHOOK_SECRET = os.getenv("PLATFORM_RAZORPAY_WEBHOOK_SECRET", "")
BILLING_GRACE_DAYS = int(os.getenv("BILLING_GRACE_DAYS", "7"))   # days a gym can keep working after its subscription ends
DEFAULT_TRIAL_DAYS = int(os.getenv("DEFAULT_TRIAL_DAYS", "14"))
BACKUP_KEEP = int(os.getenv("BACKUP_KEEP", "14"))                # how many daily database backups to keep
BACKUP_DIR = os.getenv("FITSENSE_BACKUP_DIR") or os.path.join(os.path.dirname(os.path.abspath(DB_PATH)), "backups")


def _startup_checks():
    """In production mode the server refuses to start with an unsafe setup."""
    if not IS_PROD:
        if not SUPERADMIN_PIN:
            print("NOTE: SUPERADMIN_PIN is not set. Fine on your own computer; REQUIRED on an online server.")
        return
    problems = []
    if len(SUPERADMIN_PIN) < 8:
        problems.append("SUPERADMIN_PIN must be set and at least 8 characters")
    if "*" in ALLOWED_ORIGINS or not ALLOWED_ORIGINS:
        problems.append("ALLOWED_ORIGINS must list your website address (not *)")
    if not os.getenv("FITSENSE_SECRET_KEY"):
        problems.append("FITSENSE_SECRET_KEY must be set (used to encrypt saved Razorpay/WhatsApp keys)")
    if problems:
        raise SystemExit("UNSAFE PRODUCTION SETUP:\n - " + "\n - ".join(problems))


_startup_checks()


def db():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    return conn


# ---------------- encryption of saved gym keys (Razorpay / WhatsApp secrets) ----------------
try:
    from cryptography.fernet import Fernet, InvalidToken
except Exception:           # library missing: keys stay readable in the database (install `cryptography`!)
    Fernet = None
    InvalidToken = Exception
    print("WARNING: the 'cryptography' package is not installed, so gym keys are NOT encrypted. Run: pip install cryptography")

ENC_PREFIX = "enc1:"
_FERNET = None


def _fernet():
    """Key comes from FITSENSE_SECRET_KEY, otherwise a key file next to the database (created automatically)."""
    global _FERNET
    if _FERNET is not None or Fernet is None:
        return _FERNET
    key = os.getenv("FITSENSE_SECRET_KEY", "").strip()
    if not key:
        path = os.path.join(os.path.dirname(os.path.abspath(DB_PATH)), "secret.key")
        if os.path.exists(path):
            key = open(path).read().strip()
        else:
            key = Fernet.generate_key().decode()
            with open(path, "w") as f:
                f.write(key)
            try:
                os.chmod(path, 0o600)
            except Exception:
                pass
    _FERNET = Fernet(key.encode())
    return _FERNET


def enc(value):
    value = value or ""
    if not value or value.startswith(ENC_PREFIX) or _fernet() is None:
        return value
    return ENC_PREFIX + _fernet().encrypt(value.encode()).decode()


def dec(value):
    value = value or ""
    if not value.startswith(ENC_PREFIX):
        return value
    try:
        return _fernet().decrypt(value[len(ENC_PREFIX):].encode()).decode()
    except Exception:
        print("WARNING: could not decrypt a saved key (wrong FITSENSE_SECRET_KEY?)")
        return ""


SECRET_COLS = ("razorpay_key_secret", "razorpay_webhook_secret", "whatsapp_token")


def _encrypt_existing():
    """One-time upgrade: any plain-text key already in the database becomes encrypted."""
    if _fernet() is None:
        return
    with db() as c:
        for g in c.execute("SELECT id, razorpay_key_secret, razorpay_webhook_secret, whatsapp_token FROM gyms").fetchall():
            for col in SECRET_COLS:
                if g[col] and not g[col].startswith(ENC_PREFIX):
                    c.execute(f"UPDATE gyms SET {col}=? WHERE id=?", (enc(g[col]), g["id"]))


def _add_col(c, table, col, ddl):
    cols = [r[1] for r in c.execute(f"PRAGMA table_info({table})").fetchall()]
    if col not in cols:
        c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")


def init_db():
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS gyms (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            owner_name TEXT,
            owner_phone TEXT,
            pin_salt TEXT,
            pin_hash TEXT,
            pin_temp INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active',
            created TEXT NOT NULL,
            plans TEXT,
            info TEXT,
            razorpay_key_id TEXT,
            razorpay_key_secret TEXT,
            razorpay_webhook_secret TEXT,
            whatsapp_token TEXT,
            whatsapp_phone_id TEXT,
            wa_template_expiring TEXT,
            wa_template_expired TEXT,
            wa_lang TEXT,
            last_reminder_run TEXT,
            sub_mode TEXT NOT NULL DEFAULT 'free',
            sub_amount INTEGER NOT NULL DEFAULT 0,
            sub_days INTEGER NOT NULL DEFAULT 30,
            paid_until TEXT
        );
        CREATE TABLE IF NOT EXISTS members (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL DEFAULT 1,
            no INTEGER,
            name TEXT NOT NULL,
            phone TEXT NOT NULL,
            plan TEXT NOT NULL,
            amount INTEGER NOT NULL,
            joined TEXT NOT NULL,
            expiry TEXT NOT NULL,
            paid INTEGER NOT NULL DEFAULT 1,
            paid_date TEXT,
            face TEXT,
            qr_token TEXT,
            pin_salt TEXT,
            pin_hash TEXT
        );
        CREATE TABLE IF NOT EXISTS leads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            phone TEXT NOT NULL,
            note TEXT,
            status TEXT NOT NULL DEFAULT 'new',
            created TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL DEFAULT 1,
            member_id INTEGER,
            name TEXT,
            amount INTEGER NOT NULL,
            paid_on TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS payment_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL DEFAULT 1,
            member_id INTEGER NOT NULL,
            plan TEXT NOT NULL,
            amount INTEGER NOT NULL,
            rp_id TEXT UNIQUE,
            short_url TEXT,
            status TEXT NOT NULL DEFAULT 'created',
            created TEXT NOT NULL,
            paid_at TEXT
        );
        CREATE TABLE IF NOT EXISTS reminders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL DEFAULT 1,
            member_id INTEGER NOT NULL,
            name TEXT,
            phone TEXT,
            kind TEXT NOT NULL,
            expiry TEXT NOT NULL,
            status TEXT NOT NULL,
            detail TEXT,
            ts TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL DEFAULT 1,
            member_id INTEGER,
            type TEXT NOT NULL,
            name TEXT NOT NULL,
            ts TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sub_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL,
            amount INTEGER NOT NULL,
            days INTEGER NOT NULL,
            rp_id TEXT UNIQUE,
            short_url TEXT,
            status TEXT NOT NULL DEFAULT 'created',
            created TEXT NOT NULL,
            paid_at TEXT
        );
        CREATE TABLE IF NOT EXISTS sub_payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL,
            amount INTEGER NOT NULL,
            days INTEGER NOT NULL,
            method TEXT NOT NULL,
            paid_on TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS announcements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gym_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            created TEXT NOT NULL
        );
        """)
        # --- upgrade databases created by the single-gym version ---
        for t in ("members", "leads", "payments", "payment_links", "reminders", "events"):
            _add_col(c, t, "gym_id", "INTEGER NOT NULL DEFAULT 1")
        _add_col(c, "members", "no", "INTEGER")
        _add_col(c, "members", "face", "TEXT")
        _add_col(c, "members", "qr_token", "TEXT")
        _add_col(c, "members", "pin_salt", "TEXT")
        _add_col(c, "members", "pin_hash", "TEXT")
        _add_col(c, "events", "member_id", "INTEGER")
        _add_col(c, "gyms", "sub_mode", "TEXT NOT NULL DEFAULT 'free'")
        _add_col(c, "gyms", "sub_amount", "INTEGER NOT NULL DEFAULT 0")
        _add_col(c, "gyms", "sub_days", "INTEGER NOT NULL DEFAULT 30")
        _add_col(c, "gyms", "paid_until", "TEXT")
        _add_col(c, "members", "face_consent", "TEXT")
        c.execute("""CREATE TABLE IF NOT EXISTS audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, gym_id INTEGER, actor TEXT, action TEXT NOT NULL, ip TEXT, detail TEXT)""")
        c.execute("DELETE FROM audit_log WHERE ts < ?", ((datetime.now() - timedelta(days=180)).strftime("%Y-%m-%d %H:%M:%S"),))
        c.execute("UPDATE members SET no=id WHERE no IS NULL")          # keeps old codes like M001
        for r in c.execute("SELECT id FROM members WHERE qr_token IS NULL").fetchall():
            c.execute("UPDATE members SET qr_token=? WHERE id=?", (secrets.token_hex(6), r["id"]))
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_members_gym_no ON members(gym_id, no)")
        # old single-gym data becomes gym #1 ("main"), keeping its owner PIN
        has_old = c.execute("SELECT (SELECT COUNT(*) FROM members)+(SELECT COUNT(*) FROM leads)+(SELECT COUNT(*) FROM settings WHERE key='pin_hash') n").fetchone()["n"]
        if has_old and not c.execute("SELECT 1 FROM gyms").fetchone():
            s = {r["key"]: r["value"] for r in c.execute("SELECT key, value FROM settings").fetchall()}
            c.execute(
                """INSERT INTO gyms (id, code, name, pin_salt, pin_hash, status, created, plans, info,
                   razorpay_key_id, razorpay_key_secret, razorpay_webhook_secret, whatsapp_token, whatsapp_phone_id)
                   VALUES (1,'main',?,?,?, 'active', ?, ?, ?, ?,?,?,?,?)""",
                (GYM_NAME, s.get("pin_salt"), s.get("pin_hash"), now_str(), json.dumps(DEFAULT_PLANS), DEFAULT_INFO,
                 os.getenv("RAZORPAY_KEY_ID", ""), os.getenv("RAZORPAY_KEY_SECRET", ""), os.getenv("RAZORPAY_WEBHOOK_SECRET", ""),
                 os.getenv("WHATSAPP_TOKEN", ""), os.getenv("WHATSAPP_PHONE_ID", "")),
            )


def now_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_str():
    return date.today().isoformat()


init_db()
_encrypt_existing()


def get_setting(key):
    with db() as c:
        r = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r["value"] if r else None


def set_setting(key, value):
    with db() as c:
        c.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def log_event(conn, gym_id, type_, name, member_id=None):
    conn.execute("INSERT INTO events (gym_id, member_id, type, name, ts) VALUES (?,?,?,?,?)",
                 (gym_id, member_id, type_, name, now_str()))


# ---------------- gyms & plans ----------------
def gym_plans(g):
    try:
        p = json.loads(g["plans"]) if g["plans"] else None
    except Exception:
        p = None
    return p or DEFAULT_PLANS


def plans_list(g):
    return [{"name": k, "days": v["days"], "amount": v["amount"]} for k, v in gym_plans(g).items()]


def get_gym_by_code(code):
    with db() as c:
        return c.execute("SELECT * FROM gyms WHERE code=?", (norm_code(code),)).fetchone()


def get_gym(gym_id):
    with db() as c:
        return c.execute("SELECT * FROM gyms WHERE id=?", (gym_id,)).fetchone()


def norm_code(s):
    return re.sub(r"[^a-z0-9-]", "", str(s or "").strip().lower())


def parse_member_no(s):
    m = re.fullmatch(r"[mM]?\s*0*(\d+)", str(s or "").strip())
    return int(m.group(1)) if m else None


def billing_info(g):
    """Subscription state of a gym: free | active | past_due (still works, warned) | expired (blocked until paid)."""
    mode = g["sub_mode"] or "free"
    info = {"mode": mode, "state": "free", "paidUntil": g["paid_until"], "amount": g["sub_amount"] or 0,
            "days": g["sub_days"] or 30, "graceDays": BILLING_GRACE_DAYS, "daysLeft": None}
    if mode != "paid":
        return info
    today = date.today()
    until = date.fromisoformat(g["paid_until"]) if g["paid_until"] else today - timedelta(days=BILLING_GRACE_DAYS + 1)
    info["daysLeft"] = (until - today).days
    if until >= today:
        info["state"] = "active"
    elif today <= until + timedelta(days=BILLING_GRACE_DAYS):
        info["state"] = "past_due"
    else:
        info["state"] = "expired"
    return info


def razorpay_ready(g):
    return bool(g["razorpay_key_id"] and g["razorpay_key_secret"])


def whatsapp_ready(g):
    return bool(g["whatsapp_token"] and g["whatsapp_phone_id"])


def member_out(r):
    expired = r["expiry"] < today_str()
    days_left = (date.fromisoformat(r["expiry"]) - date.today()).days
    return {
        "id": r["id"],
        "no": r["no"],
        "code": f"M{r['no']:03d}",
        "name": r["name"],
        "phone": r["phone"],
        "plan": r["plan"],
        "amount": r["amount"],
        "joined": r["joined"],
        "expiry": r["expiry"],
        "status": "expired" if expired else "active",
        "fees": "paid" if (r["paid"] and not expired) else "due",
        "daysLeft": days_left,
        "paidDate": r["paid_date"],
        "faceCount": len(json.loads(r["face"])) if r["face"] else 0,
        "qrToken": r["qr_token"],
        "hasPin": bool(r["pin_hash"]),
    }


def gym_public(g):
    return {"code": g["code"], "name": g["name"], "plans": plans_list(g), "info": g["info"] or ""}


def gym_private(g):
    d = gym_public(g)
    d.update({
        "id": g["id"], "status": g["status"], "ownerName": g["owner_name"] or "", "ownerPhone": g["owner_phone"] or "",
        "pinTemp": bool(g["pin_temp"]),
        "billing": billing_info(g),
        "razorpay": {"keyId": g["razorpay_key_id"] or "", "hasSecret": bool(g["razorpay_key_secret"]), "hasWebhookSecret": bool(g["razorpay_webhook_secret"])},
        "whatsapp": {"hasToken": bool(g["whatsapp_token"]), "phoneId": g["whatsapp_phone_id"] or "",
                     "templateExpiring": g["wa_template_expiring"] or DEFAULT_TEMPLATE_EXPIRING,
                     "templateExpired": g["wa_template_expired"] or DEFAULT_TEMPLATE_EXPIRED,
                     "lang": g["wa_lang"] or DEFAULT_TEMPLATE_LANG},
    })
    return d


def save_lead(gym_id, name, phone, note=""):
    with db() as c:
        exists = c.execute("SELECT id FROM leads WHERE gym_id=? AND phone=?", (gym_id, phone)).fetchone()
        if exists:
            return exists["id"]
        cur = c.execute("INSERT INTO leads (gym_id, name, phone, note, status, created) VALUES (?,?,?,?,?,?)",
                        (gym_id, name, phone, note, "new", now_str()))
        log_event(c, gym_id, "lead", name)
        return cur.lastrowid


# ---------------- PINs, sessions, lockouts ----------------
SESSION_SECONDS = 12 * 3600


class SessionStore:
    """Login sessions kept in the database (only a hash of the token is stored), so a restart does not log everyone out."""

    def __init__(self):
        with db() as c:
            c.execute("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, exp REAL NOT NULL, role TEXT NOT NULL, gym_id INTEGER, member_id INTEGER)")

    @staticmethod
    def _h(token):
        return hashlib.sha256(str(token).encode()).hexdigest()

    @staticmethod
    def _row(r):
        return {"exp": r["exp"], "role": r["role"], "gym_id": r["gym_id"], "member_id": r["member_id"]}

    def get(self, token, default=None):
        if not token:
            return default
        with db() as c:
            r = c.execute("SELECT * FROM sessions WHERE token_hash=?", (self._h(token),)).fetchone()
        return self._row(r) if r else default

    def __setitem__(self, token, s):
        with db() as c:
            c.execute("INSERT OR REPLACE INTO sessions (token_hash, exp, role, gym_id, member_id) VALUES (?,?,?,?,?)",
                      (self._h(token), s["exp"], s["role"], s.get("gym_id"), s.get("member_id")))

    def pop(self, token, default=None):
        if token:
            with db() as c:
                c.execute("DELETE FROM sessions WHERE token_hash=?", (self._h(token),))
        return default

    def purge(self):
        with db() as c:
            c.execute("DELETE FROM sessions WHERE exp < ?", (time.time(),))

    def drop_where(self, test, conn=None):
        """Logs out every session matching `test`. Pass `conn` when called inside an open database transaction."""
        def run(c):
            for r in c.execute("SELECT * FROM sessions").fetchall():
                if test(self._row(r)):
                    c.execute("DELETE FROM sessions WHERE token_hash=?", (r["token_hash"],))
        if conn is not None:
            run(conn)
        else:
            with db() as c:
                run(c)


SESSIONS = SessionStore()
LOCKS = {}      # lock key -> {"count", "until"}
HITS = {}       # rate-limit key -> [timestamps]


def hash_pin(pin, salt_hex):
    return hashlib.pbkdf2_hmac("sha256", str(pin).encode(), bytes.fromhex(salt_hex), 150000).hex()


def make_pin_hash(pin):
    salt = secrets.token_hex(16)
    return salt, hash_pin(pin, salt)


def check_pin_ok(pin, salt, stored):
    return bool(salt and stored) and hmac.compare_digest(hash_pin(pin, salt), stored)


def random_pin(n):
    return "".join(secrets.choice("0123456789") for _ in range(n))


SECRET_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"
COMMON_PASSWORDS = {"password1", "password123", "12345678a", "admin1234", "qwerty123", "abcd1234", "abc12345", "welcome123", "fitsense123", "gym12345"}


def random_secret(n=10):
    """Random owner password with letters and numbers (shown once to the admin)."""
    while True:
        pw = "".join(secrets.choice(SECRET_ALPHABET) for _ in range(n))
        if re.search(r"[A-Za-z]", pw) and re.search(r"\d", pw):
            return pw


def check_secret_format(pw):
    """Owner / admin passwords are stronger than member PINs: 8-64 characters, with letters and numbers."""
    if (not isinstance(pw, str) or not (8 <= len(pw) <= 64) or not re.search(r"[A-Za-z]", pw)
            or not re.search(r"\d", pw) or pw.lower() in COMMON_PASSWORDS):
        raise HTTPException(400, "Password must be 8 to 64 characters and contain both letters and numbers")


def client_ip(request):
    if request is None:
        return ""
    if TRUST_PROXY:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            return xff.split(",")[-1].strip()[:64]      # the last entry is the one added by our own proxy (cannot be faked)
    return request.client.host if request.client else ""


def audit(action, request=None, gym_id=None, actor="", detail=""):
    """Security log: who did what, from where (visible to the admin)."""
    ip = client_ip(request)
    print(f"AUDIT {action} gym={gym_id} actor={actor} ip={ip} {detail}")
    try:
        with db() as c:
            c.execute("INSERT INTO audit_log (ts, gym_id, actor, action, ip, detail) VALUES (?,?,?,?,?,?)",
                      (now_str(), gym_id, actor, action, ip, str(detail)[:300]))
    except Exception as e:
        print("AUDIT ERROR:", repr(e))


def check_pin_format(pin):
    if not isinstance(pin, str) or not re.fullmatch(r"\d{4,8}", pin):
        raise HTTPException(400, "PIN must be 4 to 8 digits (numbers only)")


def lock_check(key):
    wait = LOCKS.get(key, {}).get("until", 0) - time.time()
    if wait > 0:
        raise HTTPException(429, f"Too many wrong attempts. Try again in {int(wait) + 1} seconds")


def lock_fail(key, limit=5, seconds=60):
    """After `limit` wrong tries the key is locked; every further lock lasts twice as long (up to 1 hour)."""
    e = LOCKS.setdefault(key, {"count": 0, "until": 0, "level": 0})
    e["count"] += 1
    if e["count"] >= limit:
        e["count"] = 0
        e["until"] = time.time() + min(seconds * (2 ** e["level"]), 3600)
        e["level"] = min(e["level"] + 1, 6)


def lock_clear(key):
    LOCKS.pop(key, None)


def rate_limit(key, limit, window=60):
    now = time.time()
    arr = [t for t in HITS.get(key, []) if t > now - window]
    if len(arr) >= limit:
        raise HTTPException(429, "Too many requests, please slow down")
    arr.append(now)
    HITS[key] = arr


def new_session(role, gym_id=None, member_id=None):
    now = time.time()
    SESSIONS.purge()
    token = secrets.token_urlsafe(32)
    SESSIONS[token] = {"exp": now + SESSION_SECONDS, "role": role, "gym_id": gym_id, "member_id": member_id}
    return token


def _auth(token, roles, allow_expired=False):
    s = SESSIONS.get(token or "")
    if not s or s["exp"] < time.time():
        SESSIONS.pop(token or "", None)
        raise HTTPException(401, "Please log in")
    if s["role"] not in roles:
        raise HTTPException(403, "You do not have access to this")
    if s["role"] in ("owner", "member"):
        g = get_gym(s["gym_id"])
        if not g or g["status"] != "active":
            raise HTTPException(403, "This gym account is suspended. Please contact support.")
        if billing_info(g)["state"] == "expired":
            if s["role"] == "member":
                raise HTTPException(403, "This gym's service is paused. Please contact the gym.")
            if not allow_expired:
                raise HTTPException(402, "Your FitSense subscription has expired. Please renew to continue.")
    return s


def require_admin(x_auth_token: str = Header(default="")):
    return _auth(x_auth_token, ("admin",))


def require_owner(x_auth_token: str = Header(default="")):
    return _auth(x_auth_token, ("owner",))


def require_owner_billing(x_auth_token: str = Header(default="")):
    """Owner endpoints that must keep working even when the subscription has expired (so the owner can pay)."""
    return _auth(x_auth_token, ("owner",), allow_expired=True)


def require_member(x_auth_token: str = Header(default="")):
    return _auth(x_auth_token, ("member",))


def require_user(x_auth_token: str = Header(default="")):
    """Owner or member (used for the AI tools so strangers cannot use up the AI quota)."""
    return _auth(x_auth_token, ("owner", "member"))




@app.get("/")
def home():
    return {"message": "FitSense AI backend is running!"}

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/analyze-pose", dependencies=[Depends(require_user)])
async def analyze_pose(file: UploadFile = File(...)):
    contents = await file.read()
    nparr = np.frombuffer(contents, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    img_rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)

    BaseOptions = mp.tasks.BaseOptions
    PoseLandmarker = mp.tasks.vision.PoseLandmarker
    PoseLandmarkerOptions = mp.tasks.vision.PoseLandmarkerOptions
    VisionRunningMode = mp.tasks.vision.RunningMode

    options = PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=POSE_MODEL_PATH),
        running_mode=VisionRunningMode.IMAGE
    )

    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=img_rgb)

    with PoseLandmarker.create_from_options(options) as landmarker:
        result = landmarker.detect(mp_image)

    if not result.pose_landmarks or len(result.pose_landmarks) == 0:
        return {
            "detected": False,
            "feedback": "Body not detected — keep your full body in the camera frame"
        }

    landmarks = result.pose_landmarks[0]
    hip   = [landmarks[23].x, landmarks[23].y]
    knee  = [landmarks[25].x, landmarks[25].y]
    ankle = [landmarks[27].x, landmarks[27].y]
    knee_angle = calculate_angle(hip, knee, ankle)

    if knee_angle > 160:
        feedback = "Go lower — squat deeper!"
    elif knee_angle < 70:
        feedback = "Too low — come up a little"
    else:
        feedback = "Perfect squat form! Well done!"

    return {
        "detected": True,
        "knee_angle": round(knee_angle, 2),
        "feedback": feedback
    }

@app.post("/workout-plan", dependencies=[Depends(require_user)])
async def workout_plan(data: dict):
    name = data.get("name", "User")
    goal = data.get("goal", "Muscle Gain")
    level = data.get("level", "Beginner")
    weight = data.get("weight", 70)

    prompt = f"""You are an expert fitness trainer. Create a workout plan for today.
User: {name}, Goal: {goal}, Level: {level}, Weight: {weight}kg
Return ONLY valid JSON, no extra text:
{{"day":"Push Day","exercises":[{{"name":"Bench Press","sets":3,"reps":"8-10","rest":"60 sec","tip":"Keep back flat"}}],"duration":"45 minutes","calories":"300-400 kcal"}}"""

    try:
        response = client.chat.completions.create(
            model=MODEL,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=2000
        )
        text = response.choices[0].message.content.strip()
        text = text.replace("```json", "").replace("```", "").strip()
        plan = json.loads(text)
    except Exception as e:
        print("GROQ ERROR (workout/diet):", repr(e))
        plan = {
            "day": "Push Day",
            "exercises": [
                {"name": "Bench Press", "sets": 3, "reps": "8-10", "rest": "60 sec", "tip": "Keep back flat"},
                {"name": "Push Ups", "sets": 3, "reps": "12-15", "rest": "45 sec", "tip": "Full range of motion"},
                {"name": "Shoulder Press", "sets": 3, "reps": "10-12", "rest": "60 sec", "tip": "Control the weight"},
                {"name": "Tricep Dips", "sets": 3, "reps": "12-15", "rest": "45 sec", "tip": "Elbows close to body"}
            ],
            "duration": "45 minutes",
            "calories": "300-400 kcal"
        }
    return plan

@app.post("/diet-plan", dependencies=[Depends(require_user)])
async def diet_plan(data: dict):
    goal = data.get("goal", "Muscle Gain")
    weight = data.get("weight", 70)
    diet = data.get("diet", "Vegetarian")
    level = data.get("level", "Beginner")

    prompt = f"""You are an expert Indian nutritionist. Create a meal plan for today.
Goal: {goal}, Weight: {weight}kg, Diet: {diet}, Level: {level}
Return ONLY valid JSON, no extra text:
{{"calories":"2200 kcal","protein":"120g","meals":[{{"time":"8:00 AM","meal":"Breakfast","food":"4 eggs + 2 roti","calories":"450 kcal"}}]}}"""

    try:
        response = client.chat.completions.create(
            model=MODEL,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=2000
        )
        text = response.choices[0].message.content.strip()
        text = text.replace("```json", "").replace("```", "").strip()
        plan = json.loads(text)
    except Exception as e:
        print("GROQ ERROR (workout/diet):", repr(e))
        plan = {
            "calories": "2200 kcal",
            "protein": "120g",
            "meals": [
                {"time": "8:00 AM", "meal": "Breakfast", "food": "4 eggs + 2 rotis + tea", "calories": "450 kcal"},
                {"time": "1:00 PM", "meal": "Lunch", "food": "Dal rice + paneer curry", "calories": "600 kcal"},
                {"time": "4:00 PM", "meal": "Pre-Workout", "food": "Banana + peanut butter", "calories": "250 kcal"},
                {"time": "8:00 PM", "meal": "Dinner", "food": "Roti + vegetables + curd", "calories": "500 kcal"}
            ]
        }
    return plan
@app.post("/count-rep", dependencies=[Depends(require_user)])
async def count_rep(file: UploadFile = File(...), exercise: str = "squat"):
    contents = await file.read()
    nparr = np.frombuffer(contents, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    img_rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)

    BaseOptions = mp.tasks.BaseOptions
    PoseLandmarker = mp.tasks.vision.PoseLandmarker
    PoseLandmarkerOptions = mp.tasks.vision.PoseLandmarkerOptions
    VisionRunningMode = mp.tasks.vision.RunningMode

    options = PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=POSE_MODEL_PATH),
        running_mode=VisionRunningMode.IMAGE
    )

    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=img_rgb)

    with PoseLandmarker.create_from_options(options) as landmarker:
        result = landmarker.detect(mp_image)

    if not result.pose_landmarks or len(result.pose_landmarks) == 0:
        return {"detected": False, "stage": "", "feedback": "Body not detected"}

    landmarks = result.pose_landmarks[0]

    if exercise == "squat":
        hip   = [landmarks[23].x, landmarks[23].y]
        knee  = [landmarks[25].x, landmarks[25].y]
        ankle = [landmarks[27].x, landmarks[27].y]
        angle = calculate_angle(hip, knee, ankle)
        stage = "down" if angle < 120 else "up"
        feedback = f"Knee angle: {round(angle, 1)}° — {'Good squat depth!' if angle < 120 else 'Go lower'}"

    elif exercise == "pushup":
        shoulder = [landmarks[11].x, landmarks[11].y]
        elbow    = [landmarks[13].x, landmarks[13].y]
        wrist    = [landmarks[15].x, landmarks[15].y]
        angle = calculate_angle(shoulder, elbow, wrist)
        stage = "down" if angle < 90 else "up"
        feedback = f"Elbow angle: {round(angle, 1)}° — {'Good depth!' if angle < 90 else 'Neeche jao'}"

    elif exercise == "curl":
        shoulder = [landmarks[11].x, landmarks[11].y]
        elbow    = [landmarks[13].x, landmarks[13].y]
        wrist    = [landmarks[15].x, landmarks[15].y]
        angle = calculate_angle(shoulder, elbow, wrist)
        stage = "up" if angle < 50 else "down"
        feedback = f"Curl angle: {round(angle, 1)}° — {'Full curl!' if angle < 50 else 'Curl up'}"

    else:
        stage = "up"
        feedback = "Exercise detected"

    return {
        "detected": True,
        "stage": stage,
        "angle": round(angle, 1),
        "feedback": feedback
    }


# =====================================================================
#  PUBLIC: gym info + AI sales chatbot (per gym)
# =====================================================================
@app.get("/public/gym/{code}")
def public_gym(code: str):
    g = get_gym_by_code(code)
    if not g or g["status"] != "active" or billing_info(g)["state"] == "expired":
        raise HTTPException(404, "Gym not found")
    return gym_public(g)


@app.post("/sales-agent")
async def sales_agent(data: dict, request: Request):
    rate_limit("chat:" + client_ip(request), 20)
    g = get_gym_by_code(data.get("gym", ""))
    if not g or g["status"] != "active" or billing_info(g)["state"] == "expired":
        raise HTTPException(404, "Gym not found")
    message = str(data.get("message", ""))[:1000]
    history = data.get("history", [])
    if not isinstance(history, list):
        history = []

    lang = str(data.get("lang", "auto")).lower()
    lang_rule = {
        "en": "The visitor chose English. Reply in English unless they clearly write in Hindi.",
        "hi": "The visitor chose Hindi. Reply in Hindi written in Devanagari script (हिंदी), unless they clearly write in English.",
    }.get(lang, "Reply in the same language the visitor writes in.")
    plan_lines = "\n".join(f"- {p['name']} Plan: Rs. {p['amount']} for {p['days']} days" for p in plans_list(g))

    system_prompt = f"""You are a friendly AI sales agent for the gym "{g['name']}".
Your job is to help potential members join the gym and answer questions.

Gym Details:
{plan_lines}
{g['info'] or DEFAULT_INFO}

Rules:
1. Always be friendly and helpful. Only state facts that are in the gym details above; if you do not know something, say the gym team will confirm.
2. LANGUAGE: {lang_rule} You understand and can reply in English, Hindi (Devanagari) and Hinglish (Hindi in Roman letters). If the visitor writes Hinglish, reply in Hinglish.
3. If user seems interested, ask for their name and phone number
4. Keep responses short and conversational
5. If user gives name and phone, say the lead has been captured and the owner will call
6. Use emojis occasionally to be friendly
7. Never include the LEAD_CAPTURED line anywhere except as the very last line, and never translate it.

If user provides their name AND phone number, add a new last line to your response in exactly this format (no extra text on that line):
LEAD_CAPTURED|<name>|<10 digit phone number>"""

    messages_list = [{"role": "system", "content": system_prompt}]
    for h in history[-10:]:
        if isinstance(h, dict) and h.get("role") in ("user", "assistant"):
            messages_list.append({"role": h["role"], "content": str(h.get("content", ""))[:1000]})
    messages_list.append({"role": "user", "content": message})

    lead_captured = False
    try:
        response = client.chat.completions.create(model=MODEL, messages=messages_list, max_tokens=1000)
        reply = (response.choices[0].message.content or "").strip()
        m = re.search(r"LEAD_CAPTURED\|([^|\n]*)\|([^|\n]*)", reply)
        if m or "LEAD_CAPTURED" in reply:
            name = m.group(1).strip() if m else ""
            phone = re.sub(r"\D", "", m.group(2)) if m else ""
            if len(phone) < 10:
                # if the model did not return a valid phone, look in the user's messages
                all_text = " ".join([h.get("content", "") for h in history if isinstance(h, dict) and h.get("role") == "user"] + [message])
                found = re.findall(r"(?<!\d)(?:\+?91[\s-]?)?([6-9]\d{9})(?!\d)", all_text)
                phone = found[-1] if found else phone
            reply = re.sub(r"LEAD_CAPTURED.*", "", reply, flags=re.S).strip()
            if len(phone) >= 10:
                note = " | ".join([h.get("content", "") for h in history if isinstance(h, dict) and h.get("role") == "user"][-3:] + [message])[:300]
                save_lead(g["id"], name or "Unknown", phone[-10:], note)
                lead_captured = True
    except Exception as e:
        print("GROQ ERROR (sales-agent):", repr(e))
        reply = ("Sorry, the AI service is unavailable right now. Please try again in a little while. / "
                 "क्षमा करें, AI सेवा अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद कोशिश करें।")
    return {"reply": reply, "lead_captured": lead_captured}


# =====================================================================
#  LOGIN: super admin, gym owner, member
# =====================================================================
def _admin_configured():
    return bool(SUPERADMIN_PIN) or get_setting("admin_hash") is not None


@app.get("/admin/status")
def admin_status():
    return {"configured": _admin_configured(), "fromEnv": bool(SUPERADMIN_PIN)}


@app.post("/admin/setup")
def admin_setup(data: dict):
    """First-time super admin PIN (local use). On an online server set SUPERADMIN_PIN in the environment instead."""
    if _admin_configured():
        raise HTTPException(400, "Admin PIN is already set")
    pin = str(data.get("pin", ""))
    check_secret_format(pin)
    salt, h = make_pin_hash(pin)
    set_setting("admin_salt", salt)
    set_setting("admin_hash", h)
    return {"token": new_session("admin")}


@app.post("/admin/login")
def admin_login(data: dict, request: Request):
    ipk = "ip:" + client_ip(request)
    lock_check(ipk)
    lock_check("admin")
    pin = str(data.get("pin", ""))
    if SUPERADMIN_PIN:
        ok = hmac.compare_digest(pin.encode(), SUPERADMIN_PIN.encode())
    else:
        if not _admin_configured():
            raise HTTPException(400, "Set the admin PIN first")
        ok = check_pin_ok(pin, get_setting("admin_salt"), get_setting("admin_hash"))
    if not ok:
        lock_fail("admin")
        lock_fail(ipk, 15, 300)
        audit("admin_login_failed", request, None, "admin")
        raise HTTPException(401, "Incorrect password")
    lock_clear("admin")
    audit("admin_login", request, None, "admin")
    return {"token": new_session("admin")}


@app.post("/admin/change")
def admin_change(data: dict, s: dict = Depends(require_admin)):
    if SUPERADMIN_PIN:
        raise HTTPException(400, "The admin PIN is set in the server environment (SUPERADMIN_PIN)")
    if not check_pin_ok(str(data.get("old", "")), get_setting("admin_salt"), get_setting("admin_hash")):
        raise HTTPException(400, "Current PIN is incorrect")
    new = str(data.get("new", ""))
    check_secret_format(new)
    salt, h = make_pin_hash(new)
    set_setting("admin_salt", salt)
    set_setting("admin_hash", h)
    return {"ok": True}


@app.post("/auth/login")
def owner_login(data: dict, request: Request):
    """Gym owner login: gym code + owner password."""
    code = norm_code(data.get("code", ""))
    key = f"owner:{code}"
    ipk = "ip:" + client_ip(request)
    lock_check(ipk)
    lock_check(key)
    g = get_gym_by_code(code)
    if not g or not check_pin_ok(str(data.get("pin", "")), g["pin_salt"], g["pin_hash"]):
        lock_fail(key)
        lock_fail(ipk, 15, 300)
        audit("owner_login_failed", request, g["id"] if g else None, "owner", f"code={code}")
        raise HTTPException(401, "Incorrect gym code or password")
    if g["status"] != "active":
        raise HTTPException(403, "This gym account is suspended. Please contact support.")
    lock_clear(key)
    audit("owner_login", request, g["id"], "owner")
    return {"token": new_session("owner", g["id"]), "gym": gym_private(g)}


@app.post("/member/login")
def member_login(data: dict, request: Request):
    """Member login: gym code + member ID (like M001) + PIN."""
    code = norm_code(data.get("code", ""))
    no = parse_member_no(data.get("memberId", ""))
    key = f"member:{code}:{no}"
    ipk = "ip:" + client_ip(request)
    lock_check(ipk)
    lock_check(key)
    g = get_gym_by_code(code)
    r = None
    if g and no is not None:
        with db() as c:
            r = c.execute("SELECT * FROM members WHERE gym_id=? AND no=?", (g["id"], no)).fetchone()
    if not g or not r or not r["pin_hash"]:
        lock_fail(key, 5, 300)
        lock_fail(ipk, 15, 300)
        raise HTTPException(401, "Incorrect gym code, member ID or PIN. If you have no PIN yet, ask the gym.")
    if not check_pin_ok(str(data.get("pin", "")), r["pin_salt"], r["pin_hash"]):
        lock_fail(key, 5, 300)
        lock_fail(ipk, 15, 300)
        audit("member_login_failed", request, g["id"], "member", f"member={no}")
        raise HTTPException(401, "Incorrect gym code, member ID or PIN. If you have no PIN yet, ask the gym.")
    if g["status"] != "active":
        raise HTTPException(403, "This gym account is suspended. Please contact the gym.")
    if billing_info(g)["state"] == "expired":
        raise HTTPException(403, "This gym's service is paused. Please contact the gym.")
    lock_clear(key)
    return {"token": new_session("member", g["id"], r["id"]), "gym": gym_public(g), "member": member_out(r)}


@app.post("/auth/logout")
def auth_logout(x_auth_token: str = Header(default="")):
    SESSIONS.pop(x_auth_token, None)
    return {"ok": True}


@app.get("/auth/me")
def auth_me(x_auth_token: str = Header(default="")):
    s = _auth(x_auth_token, ("admin", "owner", "member"), allow_expired=True)
    if s["role"] == "admin":
        return {"role": "admin"}
    g = get_gym(s["gym_id"])
    if s["role"] == "owner":
        return {"role": "owner", "gym": gym_private(g)}
    with db() as c:
        r = c.execute("SELECT * FROM members WHERE id=? AND gym_id=?", (s["member_id"], s["gym_id"])).fetchone()
    if not r:
        raise HTTPException(401, "Please log in")
    return {"role": "member", "gym": gym_public(g), "member": member_out(r), "onlinePayment": razorpay_ready(g)}


@app.post("/auth/change")
def owner_change_pin(data: dict, request: Request, s: dict = Depends(require_owner)):
    g = get_gym(s["gym_id"])
    if not check_pin_ok(str(data.get("old", "")), g["pin_salt"], g["pin_hash"]):
        raise HTTPException(400, "Current password is incorrect")
    new = str(data.get("new", ""))
    check_secret_format(new)
    salt, h = make_pin_hash(new)
    with db() as c:
        c.execute("UPDATE gyms SET pin_salt=?, pin_hash=?, pin_temp=0 WHERE id=?", (salt, h, g["id"]))
    audit("owner_password_changed", request, g["id"], "owner")
    return {"ok": True}


@app.post("/member/change-pin")
def member_change_pin(data: dict, s: dict = Depends(require_member)):
    with db() as c:
        r = c.execute("SELECT * FROM members WHERE id=? AND gym_id=?", (s["member_id"], s["gym_id"])).fetchone()
        if not r or not check_pin_ok(str(data.get("old", "")), r["pin_salt"], r["pin_hash"]):
            raise HTTPException(400, "Current PIN is incorrect")
        new = str(data.get("new", ""))
        check_pin_format(new)
        salt, h = make_pin_hash(new)
        c.execute("UPDATE members SET pin_salt=?, pin_hash=? WHERE id=?", (salt, h, r["id"]))
    return {"ok": True}


# =====================================================================
#  SUPER ADMIN: create and manage gyms
# =====================================================================
@app.get("/admin/gyms")
def admin_list_gyms(s: dict = Depends(require_admin)):
    month = today_str()[:7]
    out = []
    with db() as c:
        for g in c.execute("SELECT * FROM gyms ORDER BY id DESC").fetchall():
            q = lambda sql, *a: c.execute(sql, a).fetchone()[0]
            d = gym_private(g)
            d.update({
                "created": g["created"],
                "members": q("SELECT COUNT(*) FROM members WHERE gym_id=?", g["id"]),
                "activeMembers": q("SELECT COUNT(*) FROM members WHERE gym_id=? AND expiry>=?", g["id"], today_str()),
                "monthlyRevenue": q("SELECT COALESCE(SUM(amount),0) FROM payments WHERE gym_id=? AND substr(paid_on,1,7)=?", g["id"], month),
                "leads": q("SELECT COUNT(*) FROM leads WHERE gym_id=?", g["id"]),
                "razorpayReady": razorpay_ready(g), "whatsappReady": whatsapp_ready(g),
            })
            out.append(d)
    return out


@app.post("/admin/gyms")
def admin_create_gym(data: dict, request: Request, s: dict = Depends(require_admin)):
    name = str(data.get("name", "")).strip()
    if len(name) < 2:
        raise HTTPException(400, "Gym name is required")
    code = norm_code(data.get("code") or re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-"))
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{2,23}", code):
        raise HTTPException(400, "Gym code must be 3-24 characters: letters, numbers and dashes")
    pin = random_secret(10)
    salt, h = make_pin_hash(pin)
    phone = re.sub(r"\D", "", str(data.get("ownerPhone", "")))[-10:]
    try:
        with db() as c:
            cur = c.execute(
                """INSERT INTO gyms (code, name, owner_name, owner_phone, pin_salt, pin_hash, pin_temp, status, created, plans, info)
                   VALUES (?,?,?,?,?,?,1,'active',?,?,?)""",
                (code, name, str(data.get("ownerName", "")).strip(), phone, salt, h, now_str(), json.dumps(DEFAULT_PLANS), DEFAULT_INFO),
            )
            g = c.execute("SELECT * FROM gyms WHERE id=?", (cur.lastrowid,)).fetchone()
    except sqlite3.IntegrityError:
        raise HTTPException(409, "This gym code is already taken")
    audit("gym_created", request, g["id"], "admin", f"code={code}")
    return {"gym": gym_private(g), "ownerPin": pin}


@app.patch("/admin/gyms/{gym_id}")
def admin_update_gym(gym_id: int, data: dict, request: Request, s: dict = Depends(require_admin)):
    g = get_gym(gym_id)
    if not g:
        raise HTTPException(404, "Gym not found")
    status_changed = None
    with db() as c:
        if "status" in data:
            if data["status"] not in ("active", "suspended"):
                raise HTTPException(400, "Invalid status")
            c.execute("UPDATE gyms SET status=? WHERE id=?", (data["status"], gym_id))
            status_changed = data["status"]
            if data["status"] == "suspended":
                SESSIONS.drop_where(lambda x: x.get("gym_id") == gym_id, conn=c)
        if str(data.get("name", "")).strip():
            c.execute("UPDATE gyms SET name=? WHERE id=?", (str(data["name"]).strip(), gym_id))
        for k, col in (("ownerName", "owner_name"), ("ownerPhone", "owner_phone")):
            if k in data:
                c.execute(f"UPDATE gyms SET {col}=? WHERE id=?", (str(data[k]).strip(), gym_id))
    if status_changed:
        audit("gym_" + status_changed, request, gym_id, "admin")
    return gym_private(get_gym(gym_id))


@app.post("/admin/gyms/{gym_id}/reset-owner-pin")
def admin_reset_owner_pin(gym_id: int, request: Request, s: dict = Depends(require_admin)):
    if not get_gym(gym_id):
        raise HTTPException(404, "Gym not found")
    audit("owner_password_reset", request, gym_id, "admin")
    pin = random_secret(10)
    salt, h = make_pin_hash(pin)
    with db() as c:
        c.execute("UPDATE gyms SET pin_salt=?, pin_hash=?, pin_temp=1 WHERE id=?", (salt, h, gym_id))
    SESSIONS.drop_where(lambda x: x.get("role") == "owner" and x.get("gym_id") == gym_id)
    return {"ownerPin": pin}


# =====================================================================
#  GYM OWNER: settings + announcements
# =====================================================================
def _clean_plans(plans):
    if not isinstance(plans, list) or not (1 <= len(plans) <= 8):
        raise HTTPException(400, "Provide 1 to 8 plans")
    out = {}
    for p in plans:
        name = str(p.get("name", "")).strip()[:30]
        try:
            days, amount = int(p.get("days")), int(p.get("amount"))
        except Exception:
            raise HTTPException(400, "Each plan needs a number of days and an amount")
        if not name or name in out or not (1 <= days <= 3650) or not (1 <= amount <= 1000000):
            raise HTTPException(400, "Invalid plan: names must be unique, days 1-3650, amount 1-1000000")
        out[name] = {"days": days, "amount": amount}
    return out


@app.get("/gym/settings")
def get_gym_settings(s: dict = Depends(require_owner)):
    return gym_private(get_gym(s["gym_id"]))


@app.put("/gym/settings")
def put_gym_settings(data: dict, request: Request, s: dict = Depends(require_owner)):
    """Fields that are missing (or empty for secrets) stay unchanged. clear=["razorpay"|"whatsapp"] removes saved keys."""
    gid = s["gym_id"]
    sets = {}
    changed_keys = False
    if "name" in data:
        if len(str(data["name"]).strip()) < 2:
            raise HTTPException(400, "Gym name is required")
        sets["name"] = str(data["name"]).strip()[:60]
    if "info" in data:
        sets["info"] = str(data["info"])[:1500]
    if "plans" in data:
        sets["plans"] = json.dumps(_clean_plans(data["plans"]))
    for k, col in (("ownerName", "owner_name"), ("ownerPhone", "owner_phone"), ("razorpayKeyId", "razorpay_key_id"),
                   ("whatsappPhoneId", "whatsapp_phone_id"), ("waTemplateExpiring", "wa_template_expiring"),
                   ("waTemplateExpired", "wa_template_expired"), ("waLang", "wa_lang")):
        if k in data:
            sets[col] = str(data[k]).strip()
    for k, col in (("razorpayKeySecret", "razorpay_key_secret"), ("razorpayWebhookSecret", "razorpay_webhook_secret"), ("whatsappToken", "whatsapp_token")):
        if str(data.get(k, "")).strip():
            sets[col] = enc(str(data[k]).strip())
            changed_keys = True
    clear = data.get("clear") or []
    if "razorpay" in clear:
        sets.update(razorpay_key_id="", razorpay_key_secret="", razorpay_webhook_secret="")
    if "whatsapp" in clear:
        sets.update(whatsapp_token="", whatsapp_phone_id="")
    if sets:
        with db() as c:
            c.execute("UPDATE gyms SET " + ", ".join(f"{k}=?" for k in sets) + " WHERE id=?", (*sets.values(), gid))
    if changed_keys or clear:
        audit("owner_keys_changed", request, gid, "owner", "payment/WhatsApp keys updated or cleared")
    return gym_private(get_gym(gid))


@app.get("/announcements")
def list_announcements(s: dict = Depends(require_user)):
    with db() as c:
        rows = c.execute("SELECT * FROM announcements WHERE gym_id=? ORDER BY pinned DESC, id DESC LIMIT 30", (s["gym_id"],)).fetchall()
    return [dict(r) for r in rows]


@app.post("/announcements")
def add_announcement(data: dict, s: dict = Depends(require_owner)):
    title, body = str(data.get("title", "")).strip()[:80], str(data.get("body", "")).strip()[:1000]
    if not title or not body:
        raise HTTPException(400, "Title and message are required")
    with db() as c:
        cur = c.execute("INSERT INTO announcements (gym_id, title, body, pinned, created) VALUES (?,?,?,?,?)",
                        (s["gym_id"], title, body, 1 if data.get("pinned") else 0, now_str()))
    return {"id": cur.lastrowid}


@app.delete("/announcements/{ann_id}")
def delete_announcement(ann_id: int, s: dict = Depends(require_owner)):
    with db() as c:
        c.execute("DELETE FROM announcements WHERE id=? AND gym_id=?", (ann_id, s["gym_id"]))
    return {"ok": True}


# ---------------- Members ----------------
@app.get("/members")
def list_members(s: dict = Depends(require_owner)):
    with db() as c:
        rows = c.execute("SELECT * FROM members WHERE gym_id=? ORDER BY id DESC", (s["gym_id"],)).fetchall()
    return [member_out(r) for r in rows]


@app.post("/members")
def add_member(data: dict, s: dict = Depends(require_owner)):
    """Adds a member and returns their one-time login PIN (the member logs in with gym code + member ID + this PIN)."""
    gid = s["gym_id"]
    plans = gym_plans(get_gym(gid))
    name = str(data.get("name", "")).strip()
    phone = re.sub(r"\D", "", str(data.get("phone", "")))[-10:]
    plan = data.get("plan") or next(iter(plans))
    if not name or len(phone) != 10:
        raise HTTPException(400, "Name and a 10-digit phone number are required")
    if plan not in plans:
        raise HTTPException(400, "Invalid plan")
    paid = 1 if data.get("paid", True) else 0
    today = date.today()
    expiry = (today + timedelta(days=plans[plan]["days"])).isoformat()
    pin = random_pin(4)
    salt, h = make_pin_hash(pin)
    with db() as c:
        no = c.execute("SELECT COALESCE(MAX(no),0)+1 FROM members WHERE gym_id=?", (gid,)).fetchone()[0]
        cur = c.execute(
            """INSERT INTO members (gym_id, no, name, phone, plan, amount, joined, expiry, paid, paid_date, qr_token, pin_salt, pin_hash)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (gid, no, name, phone, plan, plans[plan]["amount"], today.isoformat(), expiry, paid,
             today.isoformat() if paid else None, secrets.token_hex(6), salt, h),
        )
        if paid:
            c.execute("INSERT INTO payments (gym_id, member_id, name, amount, paid_on) VALUES (?,?,?,?,?)",
                      (gid, cur.lastrowid, name, plans[plan]["amount"], today.isoformat()))
            log_event(c, gid, "payment", name, cur.lastrowid)
        log_event(c, gid, "new", name, cur.lastrowid)
        row = c.execute("SELECT * FROM members WHERE id=?", (cur.lastrowid,)).fetchone()
    out = member_out(row)
    out["pin"] = pin
    return out


def _own_member(c, gym_id, member_id):
    r = c.execute("SELECT * FROM members WHERE id=? AND gym_id=?", (member_id, gym_id)).fetchone()
    if not r:
        raise HTTPException(404, "Member not found")
    return r


@app.post("/members/{member_id}/reset-pin")
def reset_member_pin(member_id: int, s: dict = Depends(require_owner)):
    pin = random_pin(4)
    salt, h = make_pin_hash(pin)
    with db() as c:
        _own_member(c, s["gym_id"], member_id)
        c.execute("UPDATE members SET pin_salt=?, pin_hash=? WHERE id=?", (salt, h, member_id))
    SESSIONS.drop_where(lambda x: x.get("role") == "member" and x.get("member_id") == member_id)
    return {"pin": pin}


def _renew(c, gym_id, member_id, plan=None):
    """Mark a member paid and move the expiry forward. Returns the updated row."""
    r = _own_member(c, gym_id, member_id)
    plans = gym_plans(c.execute("SELECT * FROM gyms WHERE id=?", (gym_id,)).fetchone())
    plan = plan or r["plan"]
    if plan not in plans:
        raise HTTPException(400, "Invalid plan (it may have been removed or renamed) — choose a current plan")
    base = max(date.today(), date.fromisoformat(r["expiry"]))
    new_expiry = (base + timedelta(days=plans[plan]["days"])).isoformat()
    c.execute("UPDATE members SET plan=?, amount=?, expiry=?, paid=1, paid_date=? WHERE id=?",
              (plan, plans[plan]["amount"], new_expiry, today_str(), member_id))
    c.execute("INSERT INTO payments (gym_id, member_id, name, amount, paid_on) VALUES (?,?,?,?,?)",
              (gym_id, member_id, r["name"], plans[plan]["amount"], today_str()))
    log_event(c, gym_id, "payment", r["name"], member_id)
    return c.execute("SELECT * FROM members WHERE id=?", (member_id,)).fetchone()


@app.post("/members/{member_id}/pay")
def pay_member(member_id: int, data: dict = None, s: dict = Depends(require_owner)):
    """Record a payment / renew membership (expiry moves forward by the plan length)."""
    data = data or {}
    with db() as c:
        row = _renew(c, s["gym_id"], member_id, data.get("plan"))
    return member_out(row)


def _delete_member(c, gym_id, member_id):
    """Removes a member and their personal data (PIN, face data, reminders, links).
    Payment and attendance history is kept for the gym's accounts, but without the person's name."""
    c.execute("UPDATE payments SET name='Deleted member', member_id=NULL WHERE member_id=? AND gym_id=?", (member_id, gym_id))
    c.execute("UPDATE events SET name='Deleted member', member_id=NULL WHERE member_id=? AND gym_id=?", (member_id, gym_id))
    c.execute("DELETE FROM payment_links WHERE member_id=? AND gym_id=?", (member_id, gym_id))
    c.execute("DELETE FROM reminders WHERE member_id=? AND gym_id=?", (member_id, gym_id))
    c.execute("DELETE FROM members WHERE id=? AND gym_id=?", (member_id, gym_id))
    SESSIONS.drop_where(lambda x: x.get("role") == "member" and x.get("member_id") == member_id, conn=c)


@app.delete("/members/{member_id}")
def delete_member(member_id: int, s: dict = Depends(require_owner)):
    with db() as c:
        _delete_member(c, s["gym_id"], member_id)
    return {"ok": True}


@app.post("/me/delete")
def me_delete(data: dict, request: Request, s: dict = Depends(require_member)):
    """A member deletes their own account (needs their PIN)."""
    with db() as c:
        r = c.execute("SELECT * FROM members WHERE id=? AND gym_id=?", (s["member_id"], s["gym_id"])).fetchone()
        if not r or not check_pin_ok(str(data.get("pin", "")), r["pin_salt"], r["pin_hash"]):
            raise HTTPException(400, "Incorrect PIN")
        _delete_member(c, s["gym_id"], r["id"])
    audit("member_self_deleted", request, s["gym_id"], "member", f"member_id={s['member_id']}")
    return {"ok": True}


def _do_entry(c, r):
    m = member_out(r)
    if m["status"] == "active":
        log_event(c, r["gym_id"], "entry", r["name"], r["id"])
    return {"allowed": m["status"] == "active", "member": m}


@app.post("/members/{member_id}/entry")
def member_entry(member_id: int, s: dict = Depends(require_owner)):
    """Gym entry (face scan / manual) — only active members are allowed in."""
    with db() as c:
        return _do_entry(c, _own_member(c, s["gym_id"], member_id))


@app.post("/entry/qr")
def entry_by_qr(data: dict, s: dict = Depends(require_owner)):
    """Entry by QR scan. The QR holds a secret member token, so a fake QR cannot be made from the member id alone."""
    m = re.fullmatch(r"FITSENSE:(\d+):([0-9a-f]{12})", str(data.get("code", "")).strip())
    if not m:
        raise HTTPException(400, "This is not a FitSense QR code")
    with db() as c:
        r = c.execute("SELECT * FROM members WHERE id=? AND gym_id=?", (int(m.group(1)), s["gym_id"])).fetchone()
        if not r or not hmac.compare_digest(r["qr_token"] or "", m.group(2)):
            raise HTTPException(400, "QR code is invalid or outdated")
        return _do_entry(c, r)


# ---------------- Leads ----------------
@app.get("/leads")
def list_leads(s: dict = Depends(require_owner)):
    with db() as c:
        rows = c.execute("SELECT * FROM leads WHERE gym_id=? ORDER BY id DESC", (s["gym_id"],)).fetchall()
    return [dict(r) for r in rows]


@app.post("/leads")
def add_lead(data: dict, s: dict = Depends(require_owner)):
    name = str(data.get("name", "")).strip()
    phone = re.sub(r"\D", "", str(data.get("phone", "")))[-10:]
    if not name or len(phone) != 10:
        raise HTTPException(400, "Name and a 10-digit phone number are required")
    return {"id": save_lead(s["gym_id"], name, phone, str(data.get("note", "")))}


@app.patch("/leads/{lead_id}")
def update_lead(lead_id: int, data: dict, s: dict = Depends(require_owner)):
    status = data.get("status")
    if status not in ("new", "hot", "warm", "cold", "converted"):
        raise HTTPException(400, "Invalid status")
    with db() as c:
        c.execute("UPDATE leads SET status=? WHERE id=? AND gym_id=?", (status, lead_id, s["gym_id"]))
    return {"ok": True}


@app.delete("/leads/{lead_id}")
def delete_lead(lead_id: int, s: dict = Depends(require_owner)):
    with db() as c:
        c.execute("DELETE FROM leads WHERE id=? AND gym_id=?", (lead_id, s["gym_id"]))
    return {"ok": True}


# ---------------- Stats + Activity ----------------
@app.get("/stats")
def stats(s: dict = Depends(require_owner)):
    gid = s["gym_id"]
    today = today_str()
    month = today[:7]
    week_ago = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")
    soon = (date.today() + timedelta(days=7)).isoformat()
    with db() as c:
        one = lambda sql, *a: c.execute(sql, a).fetchone()
        total = one("SELECT COUNT(*) n FROM members WHERE gym_id=?", gid)["n"]
        active = one("SELECT COUNT(*) n FROM members WHERE gym_id=? AND expiry>=?", gid, today)["n"]
        revenue = one("SELECT COALESCE(SUM(amount),0) s FROM payments WHERE gym_id=? AND substr(paid_on,1,7)=?", gid, month)["s"]
        due = one("SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM members WHERE gym_id=? AND (paid=0 OR expiry<?)", gid, today)
        attendance = one("SELECT COUNT(DISTINCT name) n FROM events WHERE gym_id=? AND type='entry' AND substr(ts,1,10)=?", gid, today)["n"]
        enquiries = one("SELECT COUNT(*) n FROM leads WHERE gym_id=? AND created>=?", gid, week_ago)["n"]
        expiring = one("SELECT COUNT(*) n FROM members WHERE gym_id=? AND expiry>=? AND expiry<=?", gid, today, soon)["n"]
    return {
        "totalMembers": total, "activeMembers": active, "monthlyRevenue": revenue,
        "totalDue": due["s"], "dueCount": due["n"], "todayAttendance": attendance,
        "newEnquiries": enquiries, "expiringSoon": expiring,
    }


@app.get("/activity")
def activity(s: dict = Depends(require_owner)):
    with db() as c:
        rows = c.execute("SELECT type, name, ts FROM events WHERE gym_id=? ORDER BY id DESC LIMIT 30", (s["gym_id"],)).fetchall()
    return [dict(r) for r in rows]


@app.get("/attendance")
def attendance_today(s: dict = Depends(require_owner)):
    """Today's gym entries (QR / face scan)."""
    with db() as c:
        rows = c.execute("SELECT name, ts FROM events WHERE gym_id=? AND type='entry' AND substr(ts,1,10)=? ORDER BY id DESC",
                         (s["gym_id"], today_str())).fetchall()
    return [dict(r) for r in rows]


# ---------------- Face recognition (descriptors) ----------------
# Only a 128-number face descriptor is stored, never the photo.
MAX_FACES_PER_MEMBER = 5


@app.get("/faces")
def list_faces(s: dict = Depends(require_owner)):
    """All registered faces of this gym, used for matching at scan time."""
    with db() as c:
        rows = c.execute("SELECT id, name, face FROM members WHERE gym_id=? AND face IS NOT NULL", (s["gym_id"],)).fetchall()
    return [{"id": r["id"], "name": r["name"], "descriptors": json.loads(r["face"])} for r in rows if r["face"] and json.loads(r["face"])]


@app.post("/members/{member_id}/face")
def add_face(member_id: int, data: dict, s: dict = Depends(require_owner)):
    if data.get("consent") is not True:
        raise HTTPException(400, "The member's consent is required before saving face data")
    desc = data.get("descriptor")
    if not isinstance(desc, list) or len(desc) != 128 or not all(isinstance(x, (int, float)) for x in desc):
        raise HTTPException(400, "Invalid face descriptor")
    with db() as c:
        r = _own_member(c, s["gym_id"], member_id)
        faces = json.loads(r["face"]) if r["face"] else []
        faces.append([round(float(x), 6) for x in desc])
        faces = faces[-MAX_FACES_PER_MEMBER:]
        c.execute("UPDATE members SET face=?, face_consent=COALESCE(face_consent, ?) WHERE id=?", (json.dumps(faces), now_str(), member_id))
    return {"faceCount": len(faces)}


@app.delete("/members/{member_id}/face")
def clear_face(member_id: int, s: dict = Depends(require_owner)):
    with db() as c:
        c.execute("UPDATE members SET face=NULL, face_consent=NULL WHERE id=? AND gym_id=?", (member_id, s["gym_id"]))
    return {"faceCount": 0}


# =====================================================================
#  RAZORPAY payment links (each gym uses its OWN keys; money goes to the gym)
# =====================================================================
@app.get("/integrations/status")
def integrations_status(s: dict = Depends(require_owner)):
    g = get_gym(s["gym_id"])
    return {
        "razorpay": razorpay_ready(g), "razorpayWebhook": bool(g["razorpay_webhook_secret"]),
        "whatsapp": whatsapp_ready(g), "remindersAuto": REMINDERS_AUTO, "reminderHour": REMINDER_HOUR,
        "daysBefore": REMINDER_DAYS_BEFORE, "gymName": g["name"], "webhookPath": f"/razorpay/webhook/{g['code']}",
    }


def _link_out(r):
    return {"id": r["id"], "memberId": r["member_id"], "plan": r["plan"], "amount": r["amount"],
            "url": r["short_url"], "status": r["status"], "created": r["created"], "paidAt": r["paid_at"]}


def _create_payment_link(g, member, plan):
    """Create a Razorpay Payment Link for a member (using the gym's keys) and store it."""
    if not razorpay_ready(g):
        raise HTTPException(400, "Online payment is not set up for this gym yet")
    amount = gym_plans(g)[plan]["amount"]
    body = {
        "amount": amount * 100,  # paise
        "currency": "INR",
        "accept_partial": False,
        "description": f"{g['name']} - {plan} membership",
        "customer": {"name": member["name"], "contact": "+91" + member["phone"]},
        "notify": {"sms": False, "email": False},
        "reminder_enable": False,
        "notes": {"member_id": str(member["id"]), "plan": plan, "gym": g["code"]},
    }
    try:
        resp = httpx.post(f"{RAZORPAY_API}/payment_links", json=body, auth=(g["razorpay_key_id"], dec(g["razorpay_key_secret"])), timeout=20)
    except Exception as e:
        print("RAZORPAY ERROR:", repr(e))
        raise HTTPException(502, "Could not reach Razorpay. Please try again.")
    if resp.status_code >= 400:
        print("RAZORPAY ERROR:", resp.status_code, resp.text[:300])
        try:
            msg = resp.json().get("error", {}).get("description", "")
        except Exception:
            msg = ""
        raise HTTPException(502, f"Razorpay rejected the request: {msg or resp.status_code}")
    j = resp.json()
    with db() as c:
        cur = c.execute(
            "INSERT INTO payment_links (gym_id, member_id, plan, amount, rp_id, short_url, status, created) VALUES (?,?,?,?,?,?,?,?)",
            (g["id"], member["id"], plan, amount, j["id"], j.get("short_url"), "created", now_str()),
        )
        return c.execute("SELECT * FROM payment_links WHERE id=?", (cur.lastrowid,)).fetchone()


@app.post("/members/{member_id}/payment-link")
def make_payment_link(member_id: int, data: dict = None, s: dict = Depends(require_owner)):
    data = data or {}
    g = get_gym(s["gym_id"])
    with db() as c:
        m = _own_member(c, g["id"], member_id)
    plan = data.get("plan") or m["plan"]
    if plan not in gym_plans(g):
        raise HTTPException(400, "Invalid plan")
    return _link_out(_create_payment_link(g, m, plan))


def _mark_link_paid(gym_id, rp_id):
    """Idempotent: renews the member only the first time a link is seen as paid. A gym can only settle its own links."""
    with db() as c:
        link = c.execute("SELECT * FROM payment_links WHERE rp_id=? AND gym_id=?", (rp_id, gym_id)).fetchone()
        if not link:
            return False
        if link["status"] == "paid":
            return True
        c.execute("UPDATE payment_links SET status='paid', paid_at=? WHERE id=?", (now_str(), link["id"]))
        if c.execute("SELECT 1 FROM members WHERE id=? AND gym_id=?", (link["member_id"], gym_id)).fetchone():
            _renew(c, gym_id, link["member_id"], link["plan"])
    return True


async def _handle_webhook(request: Request, g):
    if not g or not g["razorpay_webhook_secret"]:
        raise HTTPException(503, "Webhook secret is not configured")
    raw = await request.body()
    sig = request.headers.get("x-razorpay-signature", "")
    expected = hmac.new(dec(g["razorpay_webhook_secret"]).encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        raise HTTPException(400, "Invalid signature")
    try:
        event = json.loads(raw)
    except Exception:
        raise HTTPException(400, "Invalid payload")
    if event.get("event") == "payment_link.paid":
        rp_id = (((event.get("payload") or {}).get("payment_link") or {}).get("entity") or {}).get("id")
        if rp_id:
            _mark_link_paid(g["id"], rp_id)
    return {"ok": True}


@app.post("/razorpay/webhook/{code}")
async def razorpay_webhook(code: str, request: Request):
    """Razorpay calls this when a payment link is paid. The signature (HMAC-SHA256 of the raw body) is checked with THIS gym's secret."""
    return await _handle_webhook(request, get_gym_by_code(code))


@app.post("/razorpay/webhook")
async def razorpay_webhook_legacy(request: Request):
    """Old single-gym URL: goes to gym #1."""
    return await _handle_webhook(request, get_gym(1))


@app.get("/payment-links")
def list_payment_links(s: dict = Depends(require_owner)):
    with db() as c:
        rows = c.execute("SELECT * FROM payment_links WHERE gym_id=? ORDER BY id DESC LIMIT 50", (s["gym_id"],)).fetchall()
    return [_link_out(r) for r in rows]


def _refresh_link(g, link):
    """Ask Razorpay whether a link is paid (used when the webhook is not set up)."""
    if link["status"] != "paid" and razorpay_ready(g):
        try:
            resp = httpx.get(f"{RAZORPAY_API}/payment_links/{link['rp_id']}", auth=(g["razorpay_key_id"], dec(g["razorpay_key_secret"])), timeout=20)
            resp.raise_for_status()
            status = resp.json().get("status")
        except Exception as e:
            print("RAZORPAY ERROR:", repr(e))
            raise HTTPException(502, "Could not check the status with Razorpay")
        if status == "paid":
            _mark_link_paid(g["id"], link["rp_id"])
        elif status in ("cancelled", "expired"):
            with db() as c:
                c.execute("UPDATE payment_links SET status=? WHERE id=?", (status, link["id"]))
    with db() as c:
        return _link_out(c.execute("SELECT * FROM payment_links WHERE id=?", (link["id"],)).fetchone())


@app.post("/payment-links/{link_id}/refresh")
def refresh_payment_link(link_id: int, s: dict = Depends(require_owner)):
    with db() as c:
        link = c.execute("SELECT * FROM payment_links WHERE id=? AND gym_id=?", (link_id, s["gym_id"])).fetchone()
    if not link:
        raise HTTPException(404, "Payment link not found")
    return _refresh_link(get_gym(s["gym_id"]), link)


# =====================================================================
#  MEMBER PORTAL (/me/...): a member only ever sees their own data
# =====================================================================
@app.get("/me/attendance")
def me_attendance(s: dict = Depends(require_member)):
    with db() as c:
        m = c.execute("SELECT * FROM members WHERE id=?", (s["member_id"],)).fetchone()
        rows = c.execute(
            "SELECT ts FROM events WHERE gym_id=? AND type='entry' AND (member_id=? OR (member_id IS NULL AND name=?)) ORDER BY id DESC LIMIT 90",
            (s["gym_id"], m["id"], m["name"]),
        ).fetchall()
    days = sorted({r["ts"][:10] for r in rows}, reverse=True)
    month = today_str()[:7]
    return {"visits": [r["ts"] for r in rows[:30]], "daysThisMonth": len([d for d in days if d[:7] == month]), "totalDays": len(days)}


@app.post("/me/payment-link")
def me_payment_link(data: dict = None, s: dict = Depends(require_member)):
    """Member pays their own fees online. The membership renews when Razorpay confirms the payment."""
    data = data or {}
    g = get_gym(s["gym_id"])
    with db() as c:
        m = c.execute("SELECT * FROM members WHERE id=?", (s["member_id"],)).fetchone()
    plan = data.get("plan") or m["plan"]
    if plan not in gym_plans(g):
        raise HTTPException(400, "Invalid plan")
    return _link_out(_create_payment_link(g, m, plan))


@app.post("/me/payment-link/refresh")
def me_payment_refresh(s: dict = Depends(require_member)):
    g = get_gym(s["gym_id"])
    with db() as c:
        link = c.execute("SELECT * FROM payment_links WHERE member_id=? AND gym_id=? ORDER BY id DESC LIMIT 1", (s["member_id"], s["gym_id"])).fetchone()
        if not link:
            raise HTTPException(404, "No payment found")
    out = _refresh_link(g, link)
    with db() as c:
        m = c.execute("SELECT * FROM members WHERE id=?", (s["member_id"],)).fetchone()
    return {"link": out, "member": member_out(m)}


# =====================================================================
#  WHATSAPP reminders (each gym uses its OWN WhatsApp Business credentials)
# =====================================================================
def _send_whatsapp_template(g, phone, template, params):
    url = f"https://graph.facebook.com/{WHATSAPP_API_VERSION}/{g['whatsapp_phone_id']}/messages"
    body = {
        "messaging_product": "whatsapp",
        "to": "91" + phone,
        "type": "template",
        "template": {
            "name": template,
            "language": {"code": g["wa_lang"] or DEFAULT_TEMPLATE_LANG},
            "components": [{"type": "body", "parameters": [{"type": "text", "text": str(p)} for p in params]}],
        },
    }
    resp = httpx.post(url, json=body, headers={"Authorization": f"Bearer {dec(g['whatsapp_token'])}"}, timeout=20)
    if resp.status_code >= 400:
        try:
            err = resp.json().get("error", {}).get("message", "")
        except Exception:
            err = ""
        raise RuntimeError(err or f"HTTP {resp.status_code}")
    return resp.json()


def _templates(g):
    return (g["wa_template_expiring"] or DEFAULT_TEMPLATE_EXPIRING, g["wa_template_expired"] or DEFAULT_TEMPLATE_EXPIRED)


def _reminder_candidates(gym_id):
    """Members who should get a reminder today and have not had one for this expiry date yet."""
    today = date.today()
    soon = (today + timedelta(days=REMINDER_DAYS_BEFORE)).isoformat()
    out = []
    with db() as c:
        rows = c.execute("SELECT * FROM members WHERE gym_id=? AND expiry<=? ORDER BY expiry", (gym_id, soon)).fetchall()
        for r in rows:
            expired = r["expiry"] < today.isoformat()
            if expired and (today - date.fromisoformat(r["expiry"])).days > 14:
                continue  # stop nagging people who left long ago
            kind = "expired" if expired else "expiring"
            done = c.execute("SELECT 1 FROM reminders WHERE gym_id=? AND member_id=? AND kind=? AND expiry=? AND status='sent'",
                             (gym_id, r["id"], kind, r["expiry"])).fetchone()
            if not done:
                out.append((r, kind))
    return out


@app.get("/reminders/preview")
def reminders_preview(s: dict = Depends(require_owner)):
    t_exp, t_expd = _templates(get_gym(s["gym_id"]))
    return [
        {"memberId": r["id"], "name": r["name"], "phone": r["phone"], "kind": kind, "expiry": r["expiry"],
         "template": t_expd if kind == "expired" else t_exp}
        for r, kind in _reminder_candidates(s["gym_id"])
    ]


def run_reminders(g, dry_run=None):
    """Send (or, in dry run, only log) today's reminders for one gym. Each member gets one per expiry date."""
    if dry_run is None:
        dry_run = not whatsapp_ready(g)
    t_exp, t_expd = _templates(g)
    results = {"sent": 0, "failed": 0, "dryRun": 0, "dry_run": dry_run}
    for r, kind in _reminder_candidates(g["id"]):
        template = t_expd if kind == "expired" else t_exp
        status, detail = "dry_run", "Preview only - WhatsApp not sent"
        if not dry_run:
            try:
                _send_whatsapp_template(g, r["phone"], template, [r["name"], g["name"], r["expiry"], "at the front desk"])
                status, detail = "sent", template
            except Exception as e:
                print("WHATSAPP ERROR:", repr(e))
                status, detail = "failed", str(e)[:200]
        with db() as c:
            c.execute("INSERT INTO reminders (gym_id, member_id, name, phone, kind, expiry, status, detail, ts) VALUES (?,?,?,?,?,?,?,?,?)",
                      (g["id"], r["id"], r["name"], r["phone"], kind, r["expiry"], status, detail, now_str()))
        results[{"sent": "sent", "failed": "failed", "dry_run": "dryRun"}[status]] += 1
    return results


@app.post("/reminders/run")
def reminders_run(data: dict = None, s: dict = Depends(require_owner)):
    data = data or {}
    g = get_gym(s["gym_id"])
    return run_reminders(g, dry_run=bool(data.get("dryRun", False)) or not whatsapp_ready(g))


@app.get("/reminders/log")
def reminders_log(s: dict = Depends(require_owner)):
    with db() as c:
        rows = c.execute("SELECT * FROM reminders WHERE gym_id=? ORDER BY id DESC LIMIT 50", (s["gym_id"],)).fetchall()
    return [dict(r) for r in rows]


def _scheduler_loop():
    """Background thread: once a day (after REMINDER_HOUR) send reminders for every gym that has WhatsApp set up."""
    while True:
        try:
            if datetime.now().hour >= REMINDER_HOUR:
                with db() as c:
                    gyms = c.execute("SELECT * FROM gyms WHERE status='active'").fetchall()
                for g in gyms:
                    if whatsapp_ready(g) and billing_info(g)["state"] != "expired" and g["last_reminder_run"] != today_str():
                        with db() as c:
                            c.execute("UPDATE gyms SET last_reminder_run=? WHERE id=?", (today_str(), g["id"]))
                        print(f"Reminder run ({g['code']}):", run_reminders(g, dry_run=False))
        except Exception as e:
            print("SCHEDULER ERROR:", repr(e))
        time.sleep(600)


if REMINDERS_AUTO and not os.getenv("FITSENSE_NO_SCHEDULER"):
    threading.Thread(target=_scheduler_loop, daemon=True).start()



# =====================================================================
#  PLATFORM BILLING: gyms pay YOU a subscription (collected with the PLATFORM_RAZORPAY_* keys)
# =====================================================================
def platform_ready():
    return bool(PLATFORM_RZP_KEY_ID and PLATFORM_RZP_KEY_SECRET)


def _sub_link_out(r):
    return {"id": r["id"], "amount": r["amount"], "days": r["days"], "url": r["short_url"], "status": r["status"],
            "created": r["created"], "paidAt": r["paid_at"]}


def _extend_subscription(c, gym_id, days, amount, method):
    g = c.execute("SELECT * FROM gyms WHERE id=?", (gym_id,)).fetchone()
    base = date.today()
    if g["paid_until"]:
        base = max(base, date.fromisoformat(g["paid_until"]))
    new_until = (base + timedelta(days=days)).isoformat()
    c.execute("UPDATE gyms SET paid_until=? WHERE id=?", (new_until, gym_id))
    c.execute("INSERT INTO sub_payments (gym_id, amount, days, method, paid_on) VALUES (?,?,?,?,?)",
              (gym_id, amount, days, method, today_str()))
    return new_until


def _create_sub_link(g):
    if (g["sub_mode"] or "free") != "paid" or (g["sub_amount"] or 0) <= 0:
        raise HTTPException(400, "No subscription fee is set for this gym")
    if not platform_ready():
        raise HTTPException(400, "Subscription payments are not set up yet (PLATFORM_RAZORPAY keys missing on the server)")
    body = {
        "amount": g["sub_amount"] * 100, "currency": "INR", "accept_partial": False,
        "description": f"FitSense AI subscription - {g['name']} ({g['sub_days']} days)",
        "notify": {"sms": False, "email": False}, "reminder_enable": False,
        "notes": {"kind": "subscription", "gym_id": str(g["id"]), "gym": g["code"]},
    }
    phone = re.sub(r"\D", "", g["owner_phone"] or "")[-10:]
    if len(phone) == 10:
        body["customer"] = {"name": g["owner_name"] or g["name"], "contact": "+91" + phone}
    try:
        resp = httpx.post(f"{RAZORPAY_API}/payment_links", json=body, auth=(PLATFORM_RZP_KEY_ID, PLATFORM_RZP_KEY_SECRET), timeout=20)
    except Exception as e:
        print("RAZORPAY ERROR (platform):", repr(e))
        raise HTTPException(502, "Could not reach Razorpay. Please try again.")
    if resp.status_code >= 400:
        print("RAZORPAY ERROR (platform):", resp.status_code, resp.text[:300])
        raise HTTPException(502, "Razorpay rejected the request")
    j = resp.json()
    with db() as c:
        cur = c.execute("INSERT INTO sub_links (gym_id, amount, days, rp_id, short_url, status, created) VALUES (?,?,?,?,?,?,?)",
                        (g["id"], g["sub_amount"], g["sub_days"], j["id"], j.get("short_url"), "created", now_str()))
        return c.execute("SELECT * FROM sub_links WHERE id=?", (cur.lastrowid,)).fetchone()


def _mark_sub_link_paid(rp_id):
    """Idempotent: extends the subscription only the first time a link is seen as paid."""
    with db() as c:
        link = c.execute("SELECT * FROM sub_links WHERE rp_id=?", (rp_id,)).fetchone()
        if not link:
            return False
        if link["status"] == "paid":
            return True
        c.execute("UPDATE sub_links SET status='paid', paid_at=? WHERE id=?", (now_str(), link["id"]))
        if c.execute("SELECT 1 FROM gyms WHERE id=?", (link["gym_id"],)).fetchone():
            _extend_subscription(c, link["gym_id"], link["days"], link["amount"], "online")
    return True


def _refresh_sub_link(link):
    if link["status"] != "paid" and platform_ready():
        try:
            resp = httpx.get(f"{RAZORPAY_API}/payment_links/{link['rp_id']}", auth=(PLATFORM_RZP_KEY_ID, PLATFORM_RZP_KEY_SECRET), timeout=20)
            resp.raise_for_status()
            status = resp.json().get("status")
        except Exception as e:
            print("RAZORPAY ERROR (platform):", repr(e))
            raise HTTPException(502, "Could not check the status with Razorpay")
        if status == "paid":
            _mark_sub_link_paid(link["rp_id"])
        elif status in ("cancelled", "expired"):
            with db() as c:
                c.execute("UPDATE sub_links SET status=? WHERE id=?", (status, link["id"]))
    with db() as c:
        return _sub_link_out(c.execute("SELECT * FROM sub_links WHERE id=?", (link["id"],)).fetchone())


@app.post("/razorpay/platform-webhook")
async def platform_webhook(request: Request):
    """Razorpay calls this (with YOUR platform account) when a gym pays its subscription link."""
    if not PLATFORM_RZP_WEBHOOK_SECRET:
        raise HTTPException(503, "Webhook secret is not configured")
    raw = await request.body()
    sig = request.headers.get("x-razorpay-signature", "")
    expected = hmac.new(PLATFORM_RZP_WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        raise HTTPException(400, "Invalid signature")
    try:
        event = json.loads(raw)
    except Exception:
        raise HTTPException(400, "Invalid payload")
    if event.get("event") == "payment_link.paid":
        rp_id = (((event.get("payload") or {}).get("payment_link") or {}).get("entity") or {}).get("id")
        if rp_id:
            _mark_sub_link_paid(rp_id)
    return {"ok": True}


# ---- owner side
@app.get("/gym/billing")
def gym_billing(s: dict = Depends(require_owner_billing)):
    g = get_gym(s["gym_id"])
    with db() as c:
        link = c.execute("SELECT * FROM sub_links WHERE gym_id=? AND status='created' ORDER BY id DESC LIMIT 1", (g["id"],)).fetchone()
        hist = c.execute("SELECT amount, days, method, paid_on FROM sub_payments WHERE gym_id=? ORDER BY id DESC LIMIT 10", (g["id"],)).fetchall()
    return {"billing": billing_info(g), "online": platform_ready(), "link": _sub_link_out(link) if link else None,
            "history": [dict(r) for r in hist]}


@app.post("/gym/billing/payment-link")
def gym_billing_link(s: dict = Depends(require_owner_billing)):
    return _sub_link_out(_create_sub_link(get_gym(s["gym_id"])))


@app.post("/gym/billing/refresh")
def gym_billing_refresh(s: dict = Depends(require_owner_billing)):
    with db() as c:
        link = c.execute("SELECT * FROM sub_links WHERE gym_id=? ORDER BY id DESC LIMIT 1", (s["gym_id"],)).fetchone()
    if not link:
        raise HTTPException(404, "No payment found")
    out = _refresh_sub_link(link)
    return {"link": out, "billing": billing_info(get_gym(s["gym_id"]))}


# ---- admin side
@app.get("/admin/summary")
def admin_summary(s: dict = Depends(require_admin)):
    month = today_str()[:7]
    with db() as c:
        gyms = c.execute("SELECT * FROM gyms").fetchall()
        revenue = c.execute("SELECT COALESCE(SUM(amount),0) FROM sub_payments WHERE substr(paid_on,1,7)=?", (month,)).fetchone()[0]
    states = {"free": 0, "active": 0, "past_due": 0, "expired": 0}
    mrr = 0
    for g in gyms:
        b = billing_info(g)
        states[b["state"]] += 1
        if b["state"] in ("active", "past_due"):
            mrr += round(b["amount"] * 30 / b["days"])
    return {"gyms": len(gyms), "states": states, "mrr": mrr, "revenueThisMonth": revenue, "platformPayments": platform_ready()}


@app.put("/admin/gyms/{gym_id}/billing")
def admin_set_billing(gym_id: int, data: dict, s: dict = Depends(require_admin)):
    g = get_gym(gym_id)
    if not g:
        raise HTTPException(404, "Gym not found")
    mode = data.get("mode", g["sub_mode"])
    if mode not in ("free", "paid"):
        raise HTTPException(400, "Mode must be free or paid")
    try:
        amount = int(data.get("amount", g["sub_amount"]))
        days = int(data.get("days", g["sub_days"]))
    except Exception:
        raise HTTPException(400, "Amount and days must be numbers")
    if not (0 <= amount <= 1000000) or not (1 <= days <= 3650):
        raise HTTPException(400, "Amount must be 0-1000000 and days 1-3650")
    if mode == "paid" and amount <= 0:
        raise HTTPException(400, "Enter the subscription fee (more than 0) for a paid gym")
    paid_until = g["paid_until"]
    if mode == "paid":
        if "trialDays" in data and str(data["trialDays"]).strip() != "":
            try:
                trial = int(data["trialDays"])
            except Exception:
                raise HTTPException(400, "Trial days must be a number")
            if not (0 <= trial <= 365):
                raise HTTPException(400, "Trial days must be 0-365")
            paid_until = (date.today() + timedelta(days=trial)).isoformat()
        elif not paid_until:
            paid_until = (date.today() + timedelta(days=DEFAULT_TRIAL_DAYS)).isoformat()
    with db() as c:
        c.execute("UPDATE gyms SET sub_mode=?, sub_amount=?, sub_days=?, paid_until=? WHERE id=?", (mode, amount, days, paid_until, gym_id))
    return gym_private(get_gym(gym_id))


@app.post("/admin/gyms/{gym_id}/billing/mark-paid")
def admin_mark_paid(gym_id: int, request: Request, data: dict = None, s: dict = Depends(require_admin)):
    """Record an offline payment (cash / UPI) and extend the subscription."""
    data = data or {}
    g = get_gym(gym_id)
    if not g:
        raise HTTPException(404, "Gym not found")
    if (g["sub_mode"] or "free") != "paid":
        raise HTTPException(400, "This gym is on the free plan. Set a subscription fee first.")
    try:
        days = int(data.get("days") or g["sub_days"])
        amount = int(data.get("amount") if data.get("amount") not in (None, "") else g["sub_amount"])
    except Exception:
        raise HTTPException(400, "Amount and days must be numbers")
    if not (1 <= days <= 3650) or not (0 <= amount <= 1000000):
        raise HTTPException(400, "Invalid amount or days")
    with db() as c:
        _extend_subscription(c, gym_id, days, amount, "manual")
    audit("subscription_marked_paid", request, gym_id, "admin", f"amount={amount} days={days}")
    return gym_private(get_gym(gym_id))


@app.post("/admin/gyms/{gym_id}/billing/payment-link")
def admin_sub_link(gym_id: int, s: dict = Depends(require_admin)):
    g = get_gym(gym_id)
    if not g:
        raise HTTPException(404, "Gym not found")
    return _sub_link_out(_create_sub_link(g))


@app.post("/admin/gyms/{gym_id}/billing/refresh")
def admin_sub_refresh(gym_id: int, s: dict = Depends(require_admin)):
    with db() as c:
        link = c.execute("SELECT * FROM sub_links WHERE gym_id=? ORDER BY id DESC LIMIT 1", (gym_id,)).fetchone()
    if not link:
        raise HTTPException(404, "No payment link yet")
    _refresh_sub_link(link)
    return gym_private(get_gym(gym_id))


@app.delete("/admin/gyms/{gym_id}")
def admin_delete_gym(gym_id: int, request: Request, confirm: str = "", s: dict = Depends(require_admin)):
    """Permanently deletes a gym and ALL its data. The gym code must be passed as ?confirm=CODE."""
    g = get_gym(gym_id)
    if not g:
        raise HTTPException(404, "Gym not found")
    if norm_code(confirm) != g["code"]:
        raise HTTPException(400, "Type the gym code to confirm deletion")
    with db() as c:
        for t in ("members", "leads", "payments", "payment_links", "reminders", "events", "announcements", "sub_links"):
            c.execute(f"DELETE FROM {t} WHERE gym_id=?", (gym_id,))
        c.execute("DELETE FROM gyms WHERE id=?", (gym_id,))
    SESSIONS.drop_where(lambda x: x.get("gym_id") == gym_id)
    audit("gym_deleted", request, None, "admin", f"code={g['code']}")
    return {"ok": True}



# =====================================================================
#  SECURITY: backups and audit log (admin only)
# =====================================================================
def make_backup():
    """Consistent copy of the database (safe while the app is running). Old copies beyond BACKUP_KEEP are removed.
    The encryption key is NOT inside the backup."""
    os.makedirs(BACKUP_DIR, exist_ok=True)
    path = os.path.join(BACKUP_DIR, f"fitsense-{datetime.now().strftime('%Y%m%d-%H%M%S')}.db")
    src = sqlite3.connect(DB_PATH)
    dst = sqlite3.connect(path)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    files = sorted(f for f in os.listdir(BACKUP_DIR) if f.startswith("fitsense-") and f.endswith(".db"))
    for old in files[:-BACKUP_KEEP] if BACKUP_KEEP > 0 else []:
        try:
            os.remove(os.path.join(BACKUP_DIR, old))
        except Exception:
            pass
    return path


def _backup_loop():
    while True:
        try:
            os.makedirs(BACKUP_DIR, exist_ok=True)
            today = datetime.now().strftime("%Y%m%d")
            if not any(f.startswith("fitsense-" + today) for f in os.listdir(BACKUP_DIR)):
                print("Daily backup:", make_backup())
        except Exception as e:
            print("BACKUP ERROR:", repr(e))
        time.sleep(3600)


if not os.getenv("FITSENSE_NO_SCHEDULER"):
    threading.Thread(target=_backup_loop, daemon=True).start()


@app.get("/admin/backups")
def admin_list_backups(s: dict = Depends(require_admin)):
    os.makedirs(BACKUP_DIR, exist_ok=True)
    out = []
    for f in sorted(os.listdir(BACKUP_DIR), reverse=True):
        if f.startswith("fitsense-") and f.endswith(".db"):
            out.append({"name": f, "bytes": os.path.getsize(os.path.join(BACKUP_DIR, f))})
    return out


@app.get("/admin/backup/download")
def admin_download_backup(request: Request, s: dict = Depends(require_admin)):
    """Makes a fresh backup and sends it, so you always have a copy outside the server."""
    from fastapi.responses import FileResponse
    path = make_backup()
    audit("backup_downloaded", request, None, "admin", os.path.basename(path))
    return FileResponse(path, media_type="application/octet-stream", filename=os.path.basename(path))


@app.get("/admin/audit")
def admin_audit(limit: int = 100, s: dict = Depends(require_admin)):
    limit = max(1, min(int(limit), 500))
    with db() as c:
        rows = c.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    return [dict(r) for r in rows]
