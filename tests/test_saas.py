import os, sys, json, hmac, hashlib, tempfile, datetime, types, sqlite3, subprocess
d=tempfile.mkdtemp()
os.environ.update(FITSENSE_DB_PATH=d+"/t.db", GROQ_API_KEY="x", FITSENSE_NO_SCHEDULER="1")
os.environ.pop("SUPERADMIN_PIN", None)
B=os.path.abspath("work/backend"); sys.path.insert(0,B); os.chdir(B)
import main
from fastapi.testclient import TestClient
calls=[]
class R:
    def __init__(s,j,c=200): s._j=j; s.status_code=c; s.text=json.dumps(j)
    def json(s): return s._j
    def raise_for_status(s): pass
def fake_post(url,**kw):
    calls.append((url,kw))
    if "razorpay" in url:
        n=len([1 for u,_ in calls if "razorpay" in u]); return R({"id":f"plink_{n}","short_url":f"https://rzp.io/i/{n}"})
    return R({"messages":[{"id":"w"}]})
paid={"v":"created"}
main.httpx.post=fake_post; main.httpx.get=lambda u,**k:(calls.append((u,k)) or R({"status":paid["v"]}))
sent_prompts=[]
def fake_chat(**kw):
    sent_prompts.append(kw["messages"][0]["content"])
    return types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content="Sure!\nLEAD_CAPTURED|Tina|9000000001"))])
main.client.chat.completions.create=fake_chat
c=TestClient(main.app)
def H(t): return {"X-Auth-Token":t}
def ok(r,code=200): assert r.status_code==code,(r.status_code,r.text); return r.json()

# ---- super admin
assert ok(c.get("/admin/status"))["configured"] is False
assert c.get("/admin/gyms").status_code==401
at=ok(c.post("/admin/setup",json={"pin":"Admin12345"}))["token"]
assert c.post("/admin/setup",json={"pin":"111111"}).status_code==400
assert c.post("/admin/login",json={"pin":"000000"}).status_code==401
ga=ok(c.post("/admin/gyms",headers=H(at),json={"name":"Iron Pulse Gym","ownerName":"Raj","ownerPhone":"9999999999"}))
gb=ok(c.post("/admin/gyms",headers=H(at),json={"name":"Zen Fitness","code":"zen"}))
assert ga["gym"]["code"]=="iron-pulse-gym" and len(ga["ownerPin"])==10
assert c.post("/admin/gyms",headers=H(at),json={"name":"X","code":"zen"}).status_code in (400,409)
assert c.post("/admin/gyms",headers=H(at),json={"name":"Zen Again","code":"zen"}).status_code==409
# ---- owner login
assert c.post("/auth/login",json={"code":"zen","pin":"nope"}).status_code==401
ta=ok(c.post("/auth/login",json={"code":"iron-pulse-gym","pin":ga["ownerPin"]}))
tb=ok(c.post("/auth/login",json={"code":"ZEN","pin":gb["ownerPin"]}))
assert ta["gym"]["pinTemp"] is True
oa,ob=ta["token"],tb["token"]
assert c.get("/members",headers=H(at)).status_code==403          # admin token is not an owner
assert c.get("/admin/gyms",headers=H(oa)).status_code==403       # owner token is not admin
assert c.get("/members").status_code==401
ok(c.post("/auth/change",headers=H(oa),json={"old":ga["ownerPin"],"new":"Strong482913"}))
assert ok(c.get("/auth/me",headers=H(oa)))["gym"]["pinTemp"] is False
ok(c.post("/auth/login",json={"code":"iron-pulse-gym","pin":"Strong482913"}))
assert c.post("/auth/login",json={"code":"iron-pulse-gym","pin":ga["ownerPin"]}).status_code==401
# ---- isolation
ma=ok(c.post("/members",headers=H(oa),json={"name":"Ravi","phone":"9876543210","plan":"Monthly","paid":False}))
mb=ok(c.post("/members",headers=H(ob),json={"name":"Zoya","phone":"9876543211","plan":"Annual"}))
mb2=ok(c.post("/members",headers=H(ob),json={"name":"Zed","phone":"9876543212"}))
assert ma["code"]=="M001" and mb["code"]=="M001" and mb2["code"]=="M002"      # numbering is per gym
assert [m["name"] for m in ok(c.get("/members",headers=H(oa)))]==["Ravi"]
assert sorted(m["name"] for m in ok(c.get("/members",headers=H(ob))))==["Zed","Zoya"]
for method,path,body in [("post",f"/members/{mb['id']}/pay",{}),("delete",f"/members/{mb['id']}",None),("post",f"/members/{mb['id']}/entry",{}),
                         ("post",f"/members/{mb['id']}/reset-pin",{}),("post",f"/members/{mb['id']}/payment-link",{}),
                         ("post",f"/members/{mb['id']}/face",{"descriptor":[0.1]*128,"consent":True})]:
    r=getattr(c,method)(path,headers=H(oa),**({"json":body} if body is not None else {})); assert r.status_code==(200 if method=="delete" else 404),(path,r.status_code)
assert len(ok(c.get("/members",headers=H(ob))))==2   # B untouched
r=c.post("/entry/qr",headers=H(oa),json={"code":f"FITSENSE:{mb['id']}:{mb['qrToken']}"}); assert r.status_code==400
assert ok(c.post("/entry/qr",headers=H(ob),json={"code":f"FITSENSE:{mb['id']}:{mb['qrToken']}"}))["allowed"] is True
assert ok(c.get("/stats",headers=H(oa)))["totalMembers"]==1 and ok(c.get("/stats",headers=H(ob)))["totalMembers"]==2
assert ok(c.get("/stats",headers=H(oa)))["todayAttendance"]==0 and ok(c.get("/stats",headers=H(ob)))["todayAttendance"]==1
assert ok(c.get("/faces",headers=H(oa)))==[]
ok(c.post(f"/members/{mb['id']}/face",headers=H(ob),json={"descriptor":[0.1]*128,"consent":True})); assert len(ok(c.get("/faces",headers=H(ob))))==1 and ok(c.get("/faces",headers=H(oa)))==[]
# chatbot -> lead lands in the right gym, prompt uses that gym's name
ok(c.post("/sales-agent",json={"gym":"zen","message":"hi","lang":"en"}))
assert "Zen Fitness" in sent_prompts[-1] and "Iron Pulse" not in sent_prompts[-1]
assert [l["name"] for l in ok(c.get("/leads",headers=H(ob)))]==["Tina"] and ok(c.get("/leads",headers=H(oa)))==[]
assert c.post("/sales-agent",json={"gym":"nope","message":"hi"}).status_code==404
assert ok(c.get("/public/gym/zen"))["name"]=="Zen Fitness"
# AI endpoints need a login
assert c.post("/workout-plan",json={}).status_code==401
# ---- member login
assert len(mb["pin"])==4
assert c.post("/member/login",json={"code":"zen","memberId":"M001","pin":"0000" if mb["pin"]!="0000" else "1111"}).status_code==401
for ident in ("M001","m1","1"):
    t=ok(c.post("/member/login",json={"code":"zen","memberId":ident,"pin":mb["pin"]}))
tm=t["token"]; assert t["member"]["name"]=="Zoya"
assert c.post("/member/login",json={"code":"iron-pulse-gym","memberId":"M001","pin":mb["pin"]}).status_code==401   # right ID+PIN, wrong gym
for path in ("/members","/stats","/leads","/faces","/integrations/status","/reminders/log","/gym/settings"):
    assert c.get(path,headers=H(tm)).status_code==403,path
assert c.get("/admin/gyms",headers=H(tm)).status_code==403
me=ok(c.get("/auth/me",headers=H(tm))); assert me["role"]=="member" and me["member"]["name"]=="Zoya" and "plans" in me["gym"]
att=ok(c.get("/me/attendance",headers=H(tm))); assert att["totalDays"]==1 and att["daysThisMonth"]==1
assert ok(c.get("/me/attendance",headers=H(ob)) if False else c.get("/announcements",headers=H(tm))) == []
# lockout after 5 wrong tries
for i in range(5): c.post("/member/login",json={"code":"zen","memberId":"M002","pin":"x"})
assert c.post("/member/login",json={"code":"zen","memberId":"M002","pin":mb2["pin"]}).status_code==429
main.LOCKS.clear()
# change pin / owner reset
ok(c.post("/member/change-pin",headers=H(tm),json={"old":mb["pin"],"new":"7777"}))
ok(c.post("/member/login",json={"code":"zen","memberId":"M001","pin":"7777"}))
newpin=ok(c.post(f"/members/{mb['id']}/reset-pin",headers=H(ob)))["pin"]
assert c.get("/auth/me",headers=H(tm)).status_code==401           # old session killed
ok(c.post("/member/login",json={"code":"zen","memberId":"M001","pin":newpin}))
# ---- announcements
ok(c.post("/announcements",headers=H(ob),json={"title":"Holiday","body":"Closed Sunday","pinned":True}))
tm=ok(c.post("/member/login",json={"code":"zen","memberId":"M001","pin":newpin}))["token"]
assert ok(c.get("/announcements",headers=H(tm)))[0]["title"]=="Holiday" and ok(c.get("/announcements",headers=H(oa)))==[]
assert c.post("/announcements",headers=H(tm),json={"title":"x","body":"y"}).status_code==403
# ---- settings / plans / masked secrets
s=ok(c.put("/gym/settings",headers=H(ob),json={"name":"Zen Fitness Club","info":"Open 6-10","razorpayKeyId":"rzp_B","razorpayKeySecret":"secB","razorpayWebhookSecret":"whB",
   "whatsappToken":"waB","whatsappPhoneId":"PB","plans":[{"name":"Monthly","days":30,"amount":999},{"name":"Yearly","days":365,"amount":8000}]}))
assert "secB" not in json.dumps(s) and "waB" not in json.dumps(s) and s["razorpay"]["hasSecret"] and s["whatsapp"]["hasToken"]
assert c.put("/gym/settings",headers=H(ob),json={"plans":[{"name":"A","days":0,"amount":5}]}).status_code==400
ok(c.put("/gym/settings",headers=H(ob),json={"razorpayKeySecret":""}))            # empty secret = unchanged
assert ok(c.get("/gym/settings",headers=H(ob)))["razorpay"]["hasSecret"] is True
assert {p["name"] for p in ok(c.get("/public/gym/zen"))["plans"]}=={"Monthly","Yearly"}
assert ok(c.get("/integrations/status",headers=H(oa)))["razorpay"] is False
# ---- member pays online with THEIR gym's keys
calls.clear()
l=ok(c.post("/me/payment-link",headers=H(tm),json={"plan":"Yearly"}))
url,kw=calls[0]; assert kw["auth"]==("rzp_B","secB") and kw["json"]["amount"]==800000
# gym A has no razorpay -> its members get a clear error
ok(c.post(f"/members/{ma['id']}/reset-pin",headers=H(oa))); pa=ok(c.post(f"/members/{ma['id']}/reset-pin",headers=H(oa)))["pin"]
tma=ok(c.post("/member/login",json={"code":"iron-pulse-gym","memberId":"M001","pin":pa}))["token"]
r=c.post("/me/payment-link",headers=H(tma),json={}); assert r.status_code==400 and "not set up" in r.text
# webhook: right secret ok, other gym's secret rejected, other gym's route cannot settle this link
ok(c.put("/gym/settings",headers=H(oa),json={"razorpayKeyId":"rzp_A","razorpayKeySecret":"secA","razorpayWebhookSecret":"whA"}))
link_id=l["id"]; rp="plink_1"
ev=json.dumps({"event":"payment_link.paid","payload":{"payment_link":{"entity":{"id":rp}}}}).encode()
sigA=hmac.new(b"whA",ev,hashlib.sha256).hexdigest(); sigB=hmac.new(b"whB",ev,hashlib.sha256).hexdigest()
assert c.post("/razorpay/webhook/zen",content=ev,headers={"x-razorpay-signature":sigA}).status_code==400
c.post("/razorpay/webhook/iron-pulse-gym",content=ev,headers={"x-razorpay-signature":sigA})      # valid sig, but link belongs to zen -> ignored
assert ok(c.get("/auth/me",headers=H(tm)))["member"]["plan"]!="Yearly"
ok(c.post("/razorpay/webhook/zen",content=ev,headers={"x-razorpay-signature":sigB}))
ok(c.post("/razorpay/webhook/zen",content=ev,headers={"x-razorpay-signature":sigB}))             # replay
me=ok(c.get("/auth/me",headers=H(tm)))["member"]; assert me["plan"]=="Yearly" and me["amount"]==8000 and me["fees"]=="paid"
assert ok(c.get("/stats",headers=H(ob)))["monthlyRevenue"]>=8000
assert ok(c.get("/stats",headers=H(oa)))["monthlyRevenue"]==0
# member refresh path
paid["v"]="paid"; r=ok(c.post("/me/payment-link/refresh",headers=H(tm))); assert r["link"]["status"] in ("paid",)
# ---- reminders per gym use their own credentials
mm=ok(c.post("/members",headers=H(ob),json={"name":"Soon","phone":"9123456780"}))
with main.db() as cc: cc.execute("UPDATE members SET expiry=? WHERE id=?",((datetime.date.today()+datetime.timedelta(days=1)).isoformat(),mm["id"]))
ok(c.put("/gym/settings",headers=H(ob),json={"waTemplateExpiring":"zen_expiring"}))
calls.clear(); r=ok(c.post("/reminders/run",headers=H(ob),json={})); assert r["sent"]==1
u,kw=calls[0]; assert "/PB/messages" in u and kw["headers"]["Authorization"]=="Bearer waB" and kw["json"]["template"]["name"]=="zen_expiring"
assert kw["json"]["template"]["components"][0]["parameters"][1]["text"]=="Zen Fitness Club"
assert ok(c.get("/reminders/log",headers=H(oa)))==[] and ok(c.post("/reminders/run",headers=H(oa),json={}))["sent"]==0
# ---- suspend
ok(c.patch(f"/admin/gyms/{ga['gym']['id']}",headers=H(at),json={"status":"suspended"}))
assert c.get("/members",headers=H(oa)).status_code==401
assert c.post("/auth/login",json={"code":"iron-pulse-gym","pin":"Strong482913"}).status_code==403
assert c.post("/member/login",json={"code":"iron-pulse-gym","memberId":"M001","pin":pa}).status_code==403
assert c.get("/public/gym/iron-pulse-gym").status_code==404
assert len(ok(c.get("/admin/gyms",headers=H(at))))==2
ok(c.patch(f"/admin/gyms/{ga['gym']['id']}",headers=H(at),json={"status":"active"}))
newo=ok(c.post(f"/admin/gyms/{ga['gym']['id']}/reset-owner-pin",headers=H(at)))["ownerPin"]
ok(c.post("/auth/login",json={"code":"iron-pulse-gym","pin":newo}))
ok(c.post("/auth/logout",headers=H(oa)))
print("SAAS TESTS PASSED")

# ---- migration of an OLD single-gym database
old=tempfile.mkdtemp()+"/old.db"
con=sqlite3.connect(old)
con.executescript("""CREATE TABLE members (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT NOT NULL,plan TEXT NOT NULL,amount INTEGER NOT NULL,joined TEXT NOT NULL,expiry TEXT NOT NULL,paid INTEGER NOT NULL DEFAULT 1,paid_date TEXT,face TEXT,qr_token TEXT);
CREATE TABLE leads (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT NOT NULL,note TEXT,status TEXT NOT NULL DEFAULT 'new',created TEXT NOT NULL);
CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,name TEXT,amount INTEGER NOT NULL,paid_on TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL,name TEXT NOT NULL,ts TEXT NOT NULL);""")
salt=os.urandom(16).hex(); h=hashlib.pbkdf2_hmac("sha256",b"4821",bytes.fromhex(salt),150000).hex()
con.execute("INSERT INTO settings VALUES('pin_salt',?)",(salt,)); con.execute("INSERT INTO settings VALUES('pin_hash',?)",(h,))
exp=(datetime.date.today()+datetime.timedelta(days=20)).isoformat()
con.execute("INSERT INTO members (name,phone,plan,amount,joined,expiry,paid,paid_date,qr_token) VALUES ('Old Rahul','9876500000','Monthly',1500,'2026-01-01',?,1,'2026-01-01','abcdef012345')",(exp,))
con.execute("INSERT INTO members (name,phone,plan,amount,joined,expiry,paid,paid_date,qr_token) VALUES ('Old Amit','9876500001','Monthly',1500,'2026-01-01',?,1,'2026-01-01',NULL)",(exp,))
con.execute("INSERT INTO leads (name,phone,note,status,created) VALUES ('Lead','9000000002','n','new','2026-01-01 10:00:00')")
con.execute("INSERT INTO events (type,name,ts) VALUES ('entry','Old Rahul','2026-02-01 10:00:00')")
con.commit(); con.close()
code=r'''
import os,sys; sys.path.insert(0,os.environ["B"]); os.chdir(os.environ["B"])
import main
from fastapi.testclient import TestClient
c=TestClient(main.app)
t=c.post("/auth/login",json={"code":"main","pin":"4821"}); assert t.status_code==200,t.text
H={"X-Auth-Token":t.json()["token"]}
ms=c.get("/members",headers=H).json(); assert sorted(m["code"] for m in ms)==["M001","M002"], ms
assert [m for m in ms if m["name"]=="Old Rahul"][0]["qrToken"]=="abcdef012345" and all(m["qrToken"] for m in ms)
assert c.post("/entry/qr",headers=H,json={"code":"FITSENSE:1:abcdef012345"}).json()["allowed"] is True      # old QR codes still work
assert len(c.get("/leads",headers=H).json())==1 and len(c.get("/activity",headers=H).json())>=1
assert all(not m["hasPin"] for m in ms)
pin=c.post("/members/1/reset-pin",headers=H).json()["pin"]
assert c.post("/member/login",json={"code":"main","memberId":"M001","pin":pin}).status_code==200
assert c.post("/member/login",json={"code":"main","memberId":"M002","pin":"1234"}).status_code==401
print("MIGRATION OK")
'''
env=dict(os.environ, FITSENSE_DB_PATH=old, B=B)
out=subprocess.run([sys.executable,"-c",code],env=env,capture_output=True,text=True)
print(out.stdout.strip()[-300:], out.stderr.strip()[-1200:])
