import os, sys, json, types
B=os.path.abspath("work/backend"); sys.path.insert(0,B); os.chdir(B)
os.environ.update(FITSENSE_DB_PATH="/tmp/fs_e2e.db", GROQ_API_KEY="x", FITSENSE_NO_SCHEDULER="1")
for k in ("SUPERADMIN_PIN","RAZORPAY_KEY_ID","WHATSAPP_TOKEN"): os.environ.pop(k,None)
if os.path.exists("/tmp/fs_e2e.db"): os.remove("/tmp/fs_e2e.db")
import main
class R:
    def __init__(s,j,c=200): s._j=j; s.status_code=c; s.text=json.dumps(j)
    def json(s): return s._j
    def raise_for_status(s): pass
n=[0]
def post(url,**kw):
    if "razorpay" in url: n[0]+=1; return R({"id":f"plink_{n[0]}","short_url":"about:blank"})
    return R({"messages":[{"id":"x"}]})
main.httpx.post=post
main.httpx.get=lambda url,**kw: R({"status":"paid"})
def fake_create(**kw):
    msgs=kw["messages"]; last=msgs[-1]["content"]; sysmsg=msgs[0]["content"]
    if "9000000009" in last: txt="Thanks!\nLEAD_CAPTURED|Vik|9000000009"
    else: txt=("REPLY-HI" if "chose Hindi" in sysmsg else "REPLY-EN")+" gym="+sysmsg.split('"')[1]
    return types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=txt))])
main.client.chat.completions.create=fake_create
import uvicorn; uvicorn.run(main.app,host="127.0.0.1",port=8000,log_level="warning")
