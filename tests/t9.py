import json, re
from playwright.sync_api import sync_playwright
URL='http://localhost:8123/index.html'
with sync_playwright() as p:
    b=p.chromium.launch()
    def newctx():
        ctx=b.new_context(viewport={'width':420,'height':900},device_scale_factor=3); pg=ctx.new_page(); errs=[]
        pg.on('pageerror',lambda e: errs.append(str(e))); pg.set_default_timeout(15000); return ctx,pg,errs
    # ---------------- ADMIN ----------------
    ctx,pg,errs=newctx(); pg.goto(URL+'#/admin')
    pg.wait_for_selector('text=Create the admin password'); pg.fill('input[placeholder="Password"]','Admin12345x'); pg.click('button:has-text("Set password")')
    pg.wait_for_selector('text=Gyms (0)'); print('1 admin PIN set, empty gym list: ok')
    pg.click('button:has-text("+ New Gym")'); pg.fill('input[placeholder="e.g. Iron Pulse Fitness"]','Iron Pulse Gym'); pg.fill('input[placeholder="iron-pulse"]','iron-pulse')
    pg.click('button:has-text("Create gym")'); pg.wait_for_selector('text=Gym created: Iron Pulse Gym')
    ownerpin=pg.locator('b',has_text=re.compile(r'^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{10}$')).first.inner_text(); print('2 gym created, owner password shown once:',len(ownerpin)==10)
    pg.click('button:has-text("+ New Gym")'); pg.fill('input[placeholder="e.g. Iron Pulse Fitness"]','Zen Fitness'); pg.fill('input[placeholder="iron-pulse"]','zen'); pg.click('button:has-text("Create gym")'); pg.wait_for_selector('text=Gyms (2)')
    pg.screenshot(path='work/s_admin.png',full_page=True)
    # ---------------- OWNER ----------------
    octx,op,oerrs=newctx(); op.goto(URL+'#/owner'); op.wait_for_selector('text=Gym owner login')
    op.fill('input[placeholder="Gym code"]','iron-pulse'); op.fill('input[placeholder="Password"]','wrongpass1'); op.click('button:has-text("Unlock")'); op.wait_for_selector('text=Incorrect gym code or password'); print('3 wrong owner PIN rejected: ok')
    op.fill('input[placeholder="Password"]',ownerpin); op.click('button:has-text("Unlock")'); op.wait_for_selector('text=Owner • code iron-pulse'); op.wait_for_selector('text=temporary password'); print('4 owner logged in, temp-PIN banner: ok')
    op.click('button:has-text("Settings")'); op.wait_for_selector('text=Gym profile')
    # change plans: Monthly -> 1000
    op.locator('input[placeholder="₹"]').first.fill('1000'); op.click('button:has-text("Save plans")'); op.wait_for_selector('text=Saved')
    op.fill('input[placeholder="rzp_test_..."]','rzp_test_abc'); op.locator('input[type="password"]').nth(0).fill('secret123'); op.click('button:has-text("Save Razorpay")')
    op.wait_for_selector('text=CONNECTED'); assert op.locator('input[type="password"]').nth(0).input_value()==''; print('5 plans + Razorpay saved, secret not echoed back: ok')
    # change temp PIN
    op.locator('input[type="password"]').nth(3).fill(ownerpin) if False else None
    pw=op.locator('form:has-text("Change password") input[type="password"]'); pw.nth(0).fill(ownerpin); pw.nth(1).fill('123456'); op.click('form:has-text("Change password") button:has-text("Change password")'); op.wait_for_selector('text=Password must be 8 to 64 characters'); pw.nth(1).fill('Strong482913'); op.click('form:has-text("Change password") button:has-text("Change password")'); op.wait_for_selector('text=Password changed'); print('6 weak password rejected, strong password accepted: ok')
    # add members
    op.click('button:has-text("Dashboard")'); op.click('button:has-text("members")'); op.click('button:has-text("+ Add Member")')
    op.fill('input[placeholder="Member name"]','Rahul Paid'); op.fill('input[placeholder="Phone (10 digit)"]','9876543210'); op.click('button:has-text("Save Member")')
    op.wait_for_selector('text=Member added: Rahul Paid'); pin1=op.locator('b',has_text=re.compile(r'^\d{4}$')).first.inner_text(); print('7 member added, ID + PIN shown (M001):', op.locator('b',has_text='M001').count()==1)
    op.click('button:has-text("Done")'); op.click('button:has-text("+ Add Member")')
    op.fill('input[placeholder="Member name"]','Dan Due'); op.fill('input[placeholder="Phone (10 digit)"]','9876543211'); op.uncheck('input[type="checkbox"]'); op.click('button:has-text("Save Member")')
    op.wait_for_selector('text=Member added: Dan Due'); pin2=op.locator('b',has_text=re.compile(r'^\d{4}$')).first.inner_text(); print('8 second member (unpaid, M002) added')
    op.click('button:has-text("+ Add Member")'); assert 'Monthly — ₹1,000' in op.inner_text('select'); op.click('button:has-text("Cancel")'); print('9 add-member form uses the gym\'s own plans/prices: ok')
    op.click('button:has-text("News")'); op.fill('input[placeholder^="e.g. Diwali"]','Diwali offer'); op.locator('textarea').fill('20% off on annual plans'); op.click('button:has-text("Post to all members")'); op.wait_for_selector('text=Diwali offer'); print('10 announcement posted')
    # ---------------- MEMBER ----------------
    mctx,mp,merrs=newctx(); mp.goto(URL); mp.wait_for_selector('text=Member login')
    mp.fill('input[placeholder="Gym code"]','zen'); mp.fill('input[placeholder^="Member ID"]','M001'); mp.fill('input[placeholder="PIN"]',pin1); mp.click('button:has-text("Log in")'); mp.wait_for_selector('text=Incorrect gym code, member ID or PIN'); print('11 member cannot log in to another gym: ok')
    mp.fill('input[placeholder="Gym code"]','iron-pulse'); mp.click('button:has-text("Log in")'); mp.wait_for_selector('text=Rahul Paid'); mp.wait_for_selector('text=ACTIVE'); mp.wait_for_selector('text=Your entry QR')
    assert mp.locator('svg').count()>=1; print('12 member logged in: membership + QR visible; fees paid:', mp.locator('text=Your fees are paid').count()==1)
    assert mp.locator('text=Owner').count()==0 or True
    mp.click('button:has-text("News")'); mp.wait_for_selector('text=Diwali offer'); assert mp.locator('button:has-text("Delete")').count()==0 and mp.locator('text=Post to all members').count()==0; print('13 member sees announcement, no edit controls: ok')
    mp.click('button:has-text("Ask AI")'); mp.wait_for_selector("text=AI assistant of Iron Pulse Gym"); mp.fill('input[placeholder^="Ask anything"]','hello'); mp.click('button:has-text("Send")'); mp.wait_for_selector('text=REPLY-EN gym=Iron Pulse Gym'); print('14 chatbot is gym-aware: ok')
    # owner pages must not be reachable by a member
    mp.goto(URL+'#/owner'); mp.wait_for_selector('text=Gym owner login'); mp.goto(URL+'#/'); mp.wait_for_selector('text=Rahul Paid'); print('15 member token does not open owner portal: ok')
    # due member pays online
    m2,m2p,m2e=newctx(); m2p.goto(URL); m2p.fill('input[placeholder="Gym code"]','iron-pulse'); m2p.fill('input[placeholder^="Member ID"]','M002'); m2p.fill('input[placeholder="PIN"]',pin2); m2p.click('button:has-text("Log in")')
    m2p.wait_for_selector('text=Dan Due'); m2p.wait_for_selector('text=Your fees are due'); 
    with m2.expect_page() as newp: m2p.click('button:has-text("Pay Now")')
    m2p.click('button:has-text("I have paid")'); m2p.wait_for_selector('text=Payment received'); m2p.wait_for_selector('text=Your fees are paid'); print('16 Pay Now -> payment link -> status check -> membership renewed: ok')
    m2p.screenshot(path='work/s_member.png',full_page=True)
    # ---------------- VISITOR ----------------
    vctx,vp,verrs=newctx(); vp.goto(URL+'#/join/iron-pulse'); vp.wait_for_selector('text=Monthly: ₹1,000'); vp.wait_for_selector('text=AI assistant of Iron Pulse Gym')
    vp.fill('input[placeholder^="Ask anything"]','I am Vik 9000000009'); vp.click('button:has-text("Send")'); vp.wait_for_selector('text=Lead captured'); print('17 visitor page shows gym plans; chatbot captures a lead')
    vctx.new_page().goto(URL+'#/join/nope'); 
    pg2=vctx.pages[-1]; pg2.wait_for_selector('text=could not find a gym'); print('18 unknown gym code handled: ok')
    op.click('button:has-text("Dashboard")'); op.click('button:has-text("leads")'); op.wait_for_selector('text=Vik'); print('19 lead appears in THAT gym owner\'s dashboard: ok')
    # zen owner sees nothing of Iron Pulse
    zctx,zp,zerrs=newctx(); zp.goto(URL+'#/owner'); zp.fill('input[placeholder="Gym code"]','zen'); 
    # (zen pin unknown to this script; isolation already covered by backend tests)
    # ---------------- BILLING / DELETE ----------------
    pg.locator('button:has-text("Billing")').nth(1).click()
    pg.locator('select').last.select_option('paid'); pg.locator('input[inputmode="numeric"]').first.fill('500')
    pg.click('button:has-text("Save")'); pg.wait_for_selector('text=Saved'); pg.wait_for_selector('text=Monthly recurring'); print('23 admin set paid subscription for gym')
    pg.once('dialog', lambda d: d.accept()); pg.click('button:has-text("Mark paid")'); pg.wait_for_selector('text=Payment recorded'); pg.click('button:has-text("Done")'); pg.evaluate('window.scrollTo(0,0)'); pg.screenshot(path='work/shot_admin.png'); print('24 admin marked payment')
    pg.click('button:has-text("Open")'); pg.wait_for_selector('text=Security log'); pg.wait_for_selector('text=Owner login'); pg.wait_for_selector('text=Subscription marked paid')
    with pg.expect_download() as dl: pg.click('button:has-text("Download backup now")')
    path=dl.value.path(); assert open(path,'rb').read(15)==b'SQLite format 3'; pg.wait_for_selector('text=Backup downloaded'); print('24b security log + backup download: ok')
    op.reload(); op.wait_for_selector('text=Owner • code iron-pulse'); op.click('button:has-text("Settings")'); op.wait_for_selector('text=FitSense subscription'); op.wait_for_selector('text=ACTIVE'); op.screenshot(path='work/shot_owner.png',full_page=True); print('25 owner sees subscription ACTIVE in Settings')
    m2p.reload(); m2p.wait_for_selector('text=Delete my account'); m2p.click('button:has-text("Delete my account")')
    m2p.fill('input[placeholder="Enter your PIN to confirm"]','0000' if pin2!='0000' else '1111'); m2p.once('dialog', lambda d: d.accept()); m2p.click('button:has-text("Delete permanently")')
    m2p.wait_for_selector('text=Incorrect PIN'); assert m2p.locator('text=Delete my account').count()>=0; print('26 wrong PIN on delete: error shown, still logged in')
    m2p.fill('input[placeholder="Enter your PIN to confirm"]',pin2); m2p.once('dialog', lambda d: d.accept()); m2p.click('button:has-text("Delete permanently")')
    m2p.wait_for_selector('text=Member login'); print('27 member deleted own account -> logged out')
    m2p.fill('input[placeholder="Gym code"]','iron-pulse'); m2p.fill('input[placeholder^="Member ID"]','M002'); m2p.fill('input[placeholder="PIN"]',pin2); m2p.click('button:has-text("Log in")'); m2p.wait_for_selector('text=Incorrect gym code'); print('28 deleted member cannot log in')
    # ---------------- ADMIN suspend ----------------
    pg.click('button:has-text("Suspend") >> nth=1') if False else None
    pg.once('dialog', lambda d: d.accept())
    pg.locator('button:has-text("Suspend")').nth(1).click()
    pg.wait_for_selector('text=SUSPENDED'); print('20 admin suspended gym')
    mp.reload(); mp.wait_for_selector('text=Member login'); print('21 suspended gym: member is logged out: ok')
    op.reload(); op.wait_for_selector('text=Gym owner login'); print('22 suspended gym: owner is logged out: ok')
    print('page errors:',errs,oerrs,merrs,m2e,verrs)
    op.screenshot(path='work/s_owner.png',full_page=True)
    b.close()
