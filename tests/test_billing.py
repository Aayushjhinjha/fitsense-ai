import os, sys, json, hmac, hashlib, tempfile, datetime, types
d=tempfile.mkdtemp()
os.environ.update(FITSENSE_DB_PATH=d+"/t.db", GROQ_API_KEY="x", FITSENSE_NO_SCHEDULER="1")
for k in ("SUPERADMIN_PIN","PLATFORM_RAZORPAY_KEY_ID"): os.environ.pop(k,None)
B=os.path.abspath("work/backend"); sys.path.insert(0,B); os.chdir(B)
import main
from fastapi.testclient import TestClient
calls=[]
class R:
    def __init__(s,j,c=200): s._j=j; s.status_code=c; s.text=json.dumps(j)
    def json(s): return s._j
    def raise_for_status(s): pass
def fake_post(url,**kw):
    calls.append((url,kw)); n=len(calls); return R({"id":f"plink_{n}","short_url":f"https://rzp.io/i/{n}"})
st={"v":"created"}
main.httpx.post=fake_post; main.httpx.get=lambda u,**k:R({"status":st["v"]})
main.client.chat.completions.create=lambda **kw: types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content="hi"))])
c=TestClient(main.app)
H=lambda t:{"X-Auth-Token":t}
def ok(r,code=200): assert r.status_code==code,(r.status_code,r.text); return r.json()
D=lambda n:(datetime.date.today()+datetime.timedelta(days=n)).isoformat()
def set_until(gid,date_):
    with main.db() as cc: cc.execute("UPDATE gyms SET paid_until=? WHERE id=?",(date_,gid))

at=ok(c.post("/admin/setup",json={"pin":"Admin12345"}))["token"]
g1=ok(c.post("/admin/gyms",headers=H(at),json={"name":"Alpha Gym","code":"alpha","ownerPhone":"9999999999"}))
g2=ok(c.post("/admin/gyms",headers=H(at),json={"name":"Beta Gym","code":"beta"}))
gid1,gid2=g1["gym"]["id"],g2["gym"]["id"]
o1=ok(c.post("/auth/login",json={"code":"alpha","pin":g1["ownerPin"]}))["token"]
o2=ok(c.post("/auth/login",json={"code":"beta","pin":g2["ownerPin"]}))["token"]
m1=ok(c.post("/members",headers=H(o1),json={"name":"Asha","phone":"9876543210"}))
tm1=ok(c.post("/member/login",json={"code":"alpha","memberId":"M001","pin":m1["pin"]}))["token"]
assert g1["gym"]["billing"]["state"]=="free"          # new gyms are free until you set a fee

# ---- set subscription
assert c.put(f"/admin/gyms/{gid1}/billing",headers=H(o1),json={"mode":"paid","amount":999}).status_code==403
assert c.put(f"/admin/gyms/{gid1}/billing",headers=H(at),json={"mode":"paid","amount":0}).status_code==400
b=ok(c.put(f"/admin/gyms/{gid1}/billing",headers=H(at),json={"mode":"paid","amount":999,"days":30,"trialDays":3}))["billing"]
assert b["state"]=="active" and b["daysLeft"]==3 and b["amount"]==999, b
# ---- online subscription payment with the PLATFORM keys
r=c.post(f"/admin/gyms/{gid1}/billing/payment-link",headers=H(at)); assert r.status_code==400 and "not set up" in r.text
main.PLATFORM_RZP_KEY_ID,main.PLATFORM_RZP_KEY_SECRET,main.PLATFORM_RZP_WEBHOOK_SECRET="pk","ps","pw"
calls.clear(); l=ok(c.post("/gym/billing/payment-link",headers=H(o1)))     # the owner can create it too
url,kw=calls[0]; assert kw["auth"]==("pk","ps") and kw["json"]["amount"]==99900 and kw["json"]["customer"]["contact"]=="+919999999999"
assert ok(c.get("/gym/billing",headers=H(o1)))["link"]["url"]==l["url"]
assert c.post("/gym/billing/payment-link",headers=H(o2)).status_code==400          # beta is free -> no fee
ev=json.dumps({"event":"payment_link.paid","payload":{"payment_link":{"entity":{"id":"plink_1"}}}}).encode()
assert c.post("/razorpay/platform-webhook",content=ev,headers={"x-razorpay-signature":"bad"}).status_code==400
sig=hmac.new(b"pw",ev,hashlib.sha256).hexdigest()
ok(c.post("/razorpay/platform-webhook",content=ev,headers={"x-razorpay-signature":sig})); ok(c.post("/razorpay/platform-webhook",content=ev,headers={"x-razorpay-signature":sig}))
b=ok(c.get("/gym/billing",headers=H(o1)))["billing"]; assert b["daysLeft"]==33, b        # 3 trial days + 30, replay did not add twice
sm=ok(c.get("/admin/summary",headers=H(at))); assert sm["revenueThisMonth"]==999 and sm["states"]["active"]==1 and sm["states"]["free"]==1 and sm["mrr"]==999, sm
# ---- manual payment
assert c.post(f"/admin/gyms/{gid2}/billing/mark-paid",headers=H(at),json={}).status_code==400   # free gym
ok(c.post(f"/admin/gyms/{gid1}/billing/mark-paid",headers=H(at),json={"days":30,"amount":999}))
assert ok(c.get("/gym/billing",headers=H(o1)))["billing"]["daysLeft"]==63 and ok(c.get("/admin/summary",headers=H(at)))["revenueThisMonth"]==1998
# ---- past due: still works, warned
set_until(gid1,D(-2))
b=ok(c.get("/auth/me",headers=H(o1)))["gym"]["billing"]; assert b["state"]=="past_due"
ok(c.get("/members",headers=H(o1))); ok(c.get("/auth/me",headers=H(tm1)))
# ---- expired: blocked, but the owner can still reach billing and pay
set_until(gid1,D(-10))
assert c.get("/members",headers=H(o1)).status_code==402 and c.get("/stats",headers=H(o1)).status_code==402
assert ok(c.get("/auth/me",headers=H(o1)))["gym"]["billing"]["state"]=="expired"
assert c.get("/auth/me",headers=H(tm1)).status_code==403 and c.post("/member/login",json={"code":"alpha","memberId":"M001","pin":m1["pin"]}).status_code==403
assert c.get("/public/gym/alpha").status_code==404 and c.post("/sales-agent",json={"gym":"alpha","message":"hi"}).status_code==404
l2=ok(c.post("/gym/billing/payment-link",headers=H(o1)))                      # expired owner can still pay
st["v"]="paid"; r=ok(c.post("/gym/billing/refresh",headers=H(o1))); assert r["link"]["status"]=="paid" and r["billing"]["state"]=="active"
ok(c.get("/members",headers=H(o1))); ok(c.post("/member/login",json={"code":"alpha","memberId":"M001","pin":m1["pin"]}))
assert ok(c.get("/public/gym/alpha"))["name"]=="Alpha Gym"
# ---- switching a gym back to free
b=ok(c.put(f"/admin/gyms/{gid1}/billing",headers=H(at),json={"mode":"free"}))["billing"]; assert b["state"]=="free"
print("BILLING OK")

# ---- account deletion
m2=ok(c.post("/members",headers=H(o1),json={"name":"Bina","phone":"9876543211"}))
tm2=ok(c.post("/member/login",json={"code":"alpha","memberId":"M002","pin":m2["pin"]}))["token"]
ok(c.post(f"/members/{m2['id']}/entry",headers=H(o1)))
ok(c.post(f"/members/{m2['id']}/face",headers=H(o1),json={"descriptor":[0.2]*128,"consent":True}))
assert c.post("/me/delete",headers=H(tm2),json={"pin":"0000" if m2["pin"]!="0000" else "1111"}).status_code==400
assert c.post("/me/delete",headers=H(o1),json={"pin":m2["pin"]}).status_code==403         # owner token cannot use /me/delete
ok(c.post("/me/delete",headers=H(tm2),json={"pin":m2["pin"]}))
assert c.get("/auth/me",headers=H(tm2)).status_code==401
assert c.post("/member/login",json={"code":"alpha","memberId":"M002","pin":m2["pin"]}).status_code==401
assert [m["name"] for m in ok(c.get("/members",headers=H(o1)))]==["Asha"] and ok(c.get("/faces",headers=H(o1)))==[]
with main.db() as cc:
    assert cc.execute("SELECT COUNT(*) FROM payments WHERE name='Bina'").fetchone()[0]==0 and cc.execute("SELECT COUNT(*) FROM events WHERE name='Bina'").fetchone()[0]==0
    assert cc.execute("SELECT COUNT(*) FROM payments WHERE name='Deleted member'").fetchone()[0]>=1      # the money record stays, without the name
ok(c.delete(f"/members/{m1['id']}",headers=H(o1)))
with main.db() as cc: assert cc.execute("SELECT COUNT(*) FROM events WHERE name='Asha'").fetchone()[0]==0
print("MEMBER DELETE OK")
# ---- admin deletes a whole gym
mb=ok(c.post("/members",headers=H(o2),json={"name":"Beta Guy","phone":"9876543299"}))
ok(c.post("/announcements",headers=H(o2),json={"title":"t","body":"b"}))
assert c.delete(f"/admin/gyms/{gid2}",headers=H(at)).status_code==400
assert c.delete(f"/admin/gyms/{gid2}?confirm=wrong",headers=H(at)).status_code==400
assert c.delete(f"/admin/gyms/{gid2}?confirm=beta",headers=H(o2)).status_code==403
ok(c.delete(f"/admin/gyms/{gid2}?confirm=beta",headers=H(at)))
assert c.get("/members",headers=H(o2)).status_code==401 and c.post("/auth/login",json={"code":"beta","pin":g2["ownerPin"]}).status_code==401
with main.db() as cc:
    for t in ("members","announcements","leads","payments","events"):
        assert cc.execute(f"SELECT COUNT(*) FROM {t} WHERE gym_id=?",(gid2,)).fetchone()[0]==0,t
    assert cc.execute("SELECT COUNT(*) FROM gyms WHERE id=?",(gid1,)).fetchone()[0]==1
print("GYM DELETE OK")
print("ALL BILLING/DELETE TESTS PASSED")
