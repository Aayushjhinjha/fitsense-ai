import os, sys, json, tempfile, sqlite3, subprocess, types, time
d = tempfile.mkdtemp()
os.environ.update(FITSENSE_DB_PATH=d + "/t.db", GROQ_API_KEY="x", FITSENSE_NO_SCHEDULER="1", FITSENSE_BACKUP_DIR=d + "/bk")
os.environ.pop("SUPERADMIN_PIN", None); os.environ.pop("FITSENSE_SECRET_KEY", None)
B = os.path.abspath("work/backend"); sys.path.insert(0, B); os.chdir(B)
import main
from fastapi.testclient import TestClient
c = TestClient(main.app)
def H(t): return {"X-Auth-Token": t}
def ok(r, code=200): assert r.status_code == code, (r.status_code, r.text); return r.json()

# ---- password policy
for bad in ("123456", "12345678", "abcdefgh", "short1A", "Password1"):
    assert c.post("/admin/setup", json={"pin": bad}).status_code == 400, bad
at = ok(c.post("/admin/setup", json={"pin": "Admin-9921x"}))["token"]
g = ok(c.post("/admin/gyms", headers=H(at), json={"name": "Sec Gym", "ownerPhone": "9000000009"}))
pw = g["ownerPin"]
assert len(pw) == 10 and any(ch.isdigit() for ch in pw) and any(ch.isalpha() for ch in pw)
ot = ok(c.post("/auth/login", json={"code": "sec-gym", "pin": pw}))["token"]
assert c.post("/auth/change", headers=H(ot), json={"old": pw, "new": "123456"}).status_code == 400
assert c.post("/auth/change", headers=H(ot), json={"old": "wrongwrong1", "new": "Newpass2026"}).status_code == 400
ok(c.post("/auth/change", headers=H(ot), json={"old": pw, "new": "Newpass2026"}))
print("password policy ok")

# ---- member PIN stays 4-8 digits
m = ok(c.post("/members", headers=H(ot), json={"name": "Sam", "phone": "9111111111", "plan": "Monthly"}))
mpin = ok(c.post(f"/members/{m['id']}/reset-pin", headers=H(ot)))["pin"]
assert len(mpin) == 4
mt = ok(c.post("/member/login", json={"code": "sec-gym", "memberId": "M001", "pin": mpin}))["token"]

# ---- sessions live in the database (survive a restart) and only a hash is stored
db = sqlite3.connect(d + "/t.db")
hashes = [r[0] for r in db.execute("SELECT token_hash FROM sessions")]
assert hashes and all(len(h) == 64 for h in hashes) and ot not in hashes and mt not in hashes
import importlib
main.SESSIONS = main.SessionStore()          # same as a restart: new object, same database
assert ok(c.get("/auth/me", headers=H(ot)))["role"] == "owner"
ok(c.post("/auth/logout", headers=H(ot))); assert c.get("/auth/me", headers=H(ot)).status_code == 401
ot = ok(c.post("/auth/login", json={"code": "sec-gym", "pin": "Newpass2026"}))["token"]
# expired sessions are rejected and purged
db.execute("UPDATE sessions SET exp=1"); db.commit()
assert c.get("/auth/me", headers=H(ot)).status_code == 401
ot = ok(c.post("/auth/login", json={"code": "sec-gym", "pin": "Newpass2026"}))["token"]
at = ok(c.post("/admin/login", json={"pin": "Admin-9921x"}))["token"]
print("sessions ok")

# ---- keys encrypted at rest, still usable
ok(c.put("/gym/settings", headers=H(ot), json={"razorpayKeyId": "rzp_test_abc", "razorpayKeySecret": "SECRET-VALUE-1", "razorpayWebhookSecret": "WH-SECRET-2", "whatsappToken": "WA-TOKEN-3", "whatsappPhoneId": "123"}))
row = db.execute("SELECT razorpay_key_secret, razorpay_webhook_secret, whatsapp_token FROM gyms WHERE code='sec-gym'").fetchone()
assert all(v.startswith("enc1:") for v in row) and not any("SECRET" in v or "TOKEN" in v for v in row), row
gym = main.get_gym_by_code("sec-gym")
assert main.dec(gym["razorpay_key_secret"]) == "SECRET-VALUE-1" and main.dec(gym["whatsapp_token"]) == "WA-TOKEN-3"
st = ok(c.get("/gym/settings", headers=H(ot)))
assert st["razorpay"]["hasSecret"] and "SECRET-VALUE" not in json.dumps(st)
# webhook signature still verified with the decrypted secret
import hmac, hashlib
body = json.dumps({"event": "ping"}).encode()
sig = hmac.new(b"WH-SECRET-2", body, hashlib.sha256).hexdigest()
assert c.post("/razorpay/webhook/sec-gym", content=body, headers={"X-Razorpay-Signature": sig}).status_code == 200
assert c.post("/razorpay/webhook/sec-gym", content=body, headers={"X-Razorpay-Signature": "bad"}).status_code in (400, 401, 403)
# plain-text keys from an older database are encrypted by the upgrade
db.execute("UPDATE gyms SET razorpay_key_secret='plainold' WHERE code='sec-gym'"); db.commit()
main._encrypt_existing()
assert db.execute("SELECT razorpay_key_secret FROM gyms WHERE code='sec-gym'").fetchone()[0].startswith("enc1:")
assert main.dec(main.get_gym_by_code("sec-gym")["razorpay_key_secret"]) == "plainold"
assert os.path.exists(d + "/secret.key")
print("encryption ok")

# ---- face consent
fp = f"/members/{m['id']}/face"
assert c.post(fp, headers=H(ot), json={"descriptor": [0.1] * 128}).status_code == 400
assert c.post(fp, headers=H(ot), json={"descriptor": [0.1] * 128, "consent": "yes"}).status_code == 400
ok(c.post(fp, headers=H(ot), json={"descriptor": [0.1] * 128, "consent": True}))
assert db.execute("SELECT face_consent FROM members WHERE id=?", (m["id"],)).fetchone()[0]
ok(c.delete(fp, headers=H(ot))); assert db.execute("SELECT face_consent FROM members WHERE id=?", (m["id"],)).fetchone()[0] is None
print("face consent ok")

# ---- audit log
a = ok(c.get("/admin/audit", headers=H(at)))
acts = {r["action"] for r in a}
assert {"gym_created", "owner_login", "owner_password_changed", "owner_keys_changed", "admin_login"} <= acts, acts
assert c.get("/admin/audit", headers=H(ot)).status_code == 403
print("audit ok")

# ---- login lockouts: progressive + per IP
for i in range(5): assert c.post("/auth/login", json={"code": "sec-gym", "pin": "wrong"}).status_code == 401
r = c.post("/auth/login", json={"code": "sec-gym", "pin": "wrong"}); assert r.status_code == 429
main.LOCKS["owner:sec-gym"]["until"] = 0                      # first lock ends...
for i in range(5): c.post("/auth/login", json={"code": "sec-gym", "pin": "wrong"})
assert main.LOCKS["owner:sec-gym"]["until"] - time.time() > 100        # ...second lock is longer (120 s)
main.LOCKS.clear()
for i in range(15):
    main.LOCKS.pop("owner:sec-gym", None)
    c.post("/auth/login", json={"code": "sec-gym", "pin": "wrong"})
r = c.post("/auth/login", json={"code": "sec-gym", "pin": "Newpass2026"}); assert r.status_code == 429, r.status_code   # whole IP locked
main.LOCKS.clear()
print("lockouts ok")

# ---- client ip: X-Forwarded-For only trusted behind our proxy, and only the last entry
req = types.SimpleNamespace(headers={"x-forwarded-for": "6.6.6.6, 1.2.3.4"}, client=types.SimpleNamespace(host="10.0.0.1"))
main.TRUST_PROXY = False; assert main.client_ip(req) == "10.0.0.1"
main.TRUST_PROXY = True; assert main.client_ip(req) == "1.2.3.4"; main.TRUST_PROXY = False
print("ip ok")

# ---- headers, size limit
r = c.get("/health")
for k, v in (("x-content-type-options", "nosniff"), ("x-frame-options", "DENY"), ("referrer-policy", "no-referrer")):
    assert r.headers.get(k) == v, k
assert "frame-ancestors" in r.headers["content-security-policy"] and r.headers["cache-control"] == "no-store"
assert c.post("/sales-agent", content=b"x", headers={"content-length": str(50 * 1024 * 1024), "content-type": "application/json"}).status_code == 413
print("headers ok")

# ---- backups
p1 = main.make_backup(); assert os.path.getsize(p1) > 0
chk = sqlite3.connect(p1); assert chk.execute("SELECT COUNT(*) FROM gyms").fetchone()[0] == 1; chk.close()
assert not os.path.exists(os.path.join(d, "bk", "secret.key"))
for i in range(4):
    time.sleep(1.1); main.BACKUP_KEEP = 3; main.make_backup()
assert len([f for f in os.listdir(d + "/bk") if f.endswith(".db")]) == 3
bl = ok(c.get("/admin/backups", headers=H(at))); assert len(bl) == 3
dl = c.get("/admin/backup/download", headers=H(at)); assert dl.status_code == 200 and dl.content[:15] == b"SQLite format 3"
assert c.get("/admin/backup/download", headers=H(ot)).status_code == 403
assert c.get("/admin/backup/download").status_code == 401
print("backups ok")

# ---- production mode refuses unsafe setups, hides docs
def boot(**env):
    e = dict(os.environ, FITSENSE_DB_PATH=d + "/p.db", GROQ_API_KEY="x", FITSENSE_NO_SCHEDULER="1", FITSENSE_ENV="production")
    for k in ("SUPERADMIN_PIN", "ALLOWED_ORIGINS", "FITSENSE_SECRET_KEY"): e.pop(k, None)
    e.update(env)
    return subprocess.run([sys.executable, "-c", "import main; print('BOOTED', main.app.docs_url)"], cwd=B, env=e, capture_output=True, text=True)
r = boot(); assert "UNSAFE PRODUCTION SETUP" in (r.stderr + r.stdout) and "SUPERADMIN_PIN" in r.stderr and "ALLOWED_ORIGINS" in r.stderr and "FITSENSE_SECRET_KEY" in r.stderr, r.stderr[-400:]
r = boot(SUPERADMIN_PIN="short", ALLOWED_ORIGINS="*", FITSENSE_SECRET_KEY="x"); assert "UNSAFE" in r.stderr
from cryptography.fernet import Fernet
r = boot(SUPERADMIN_PIN="LongAdmin2026", ALLOWED_ORIGINS="https://fit.example.com", FITSENSE_SECRET_KEY=Fernet.generate_key().decode())
assert "BOOTED None" in r.stdout, (r.stdout, r.stderr[-400:])
print("production checks ok")
print("ALL SECURITY TESTS PASSED")
