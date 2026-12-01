import React, { useState, useEffect, useCallback } from 'react';
import { call, portalLinks, waLink } from './api';
import { useAuth } from './auth';
import InstallButton from './InstallButton';
import SecurityPanel from './SecurityPanel';
import { Shell, card, input, btn, ghost, errBox, okBox, Field, Badge, copyText, C } from './ui';

function credentialsText(g, pin) {
  const l = portalLinks(g.code);
  return `Your ${g.name} account is ready!\n\nOwner login: ${l.owner}\nGym code: ${g.code}\nOwner password: ${pin} (please change it after your first login)\n\nMember app link (share with your members): ${l.member}\nVisitor page: ${l.visitor}`;
}

const STATE = { free: ['FREE', '#eee', '#666'], active: ['ACTIVE', C.soft, C.dark], past_due: ['PAYMENT DUE', '#fff3cd', '#856404'], expired: ['EXPIRED', '#ffe0e0', '#c00'] };

function BillingSection({ g, onChanged, onError }) {
  const b = g.billing;
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ mode: b.mode, amount: b.amount || '', days: b.days || 30, trialDays: '' });
  const [link, setLink] = useState(null);
  const [note, setNote] = useState('');
  const [label, bg, fg] = STATE[b.state] || STATE.free;
  const run = async (fn, okMsg) => {
    onError(''); setNote('');
    try { await fn(); if (okMsg) setNote(okMsg); onChanged(); } catch (e) { onError(e.message); }
  };
  const save = () => run(() => call(`/admin/gyms/${g.id}/billing`, { method: 'PUT', body: { mode: f.mode, amount: Number(f.amount) || 0, days: Number(f.days) || 30, trialDays: f.trialDays } }), 'Saved');
  const markPaid = () => { if (window.confirm(`Record a payment of ₹${b.amount} and extend ${g.name} by ${b.days} days?`)) run(() => call(`/admin/gyms/${g.id}/billing/mark-paid`, { method: 'POST', body: {} }), 'Payment recorded'); };
  const mkLink = () => run(async () => setLink(await call(`/admin/gyms/${g.id}/billing/payment-link`, { method: 'POST' })));
  const refresh = () => run(() => call(`/admin/gyms/${g.id}/billing/refresh`, { method: 'POST' }), 'Checked');
  return (
    <div style={{ borderTop: '1px solid #eee', paddingTop: '10px', marginBottom: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
        <div style={{ fontSize: '12px', color: '#555' }}>
          Subscription: <Badge bg={bg} fg={fg}>{label}</Badge>
          {b.mode === 'paid' && <> &nbsp;₹{b.amount}/{b.days}d • until {b.paidUntil || '-'}</>}
        </div>
        <button style={ghost} onClick={() => setOpen(v => !v)}>{open ? 'Close' : 'Billing'}</button>
      </div>
      {note && <div style={{ fontSize: '12px', color: C.main, marginTop: '6px' }}>{note}</div>}
      {open && (
        <div style={{ marginTop: '10px', background: '#f8f8f8', borderRadius: '10px', padding: '12px' }}>
          <Field label="Plan">
            <select style={input} value={f.mode} onChange={e => setF({ ...f, mode: e.target.value })}>
              <option value="free">Free (no subscription)</option>
              <option value="paid">Paid subscription</option>
            </select>
          </Field>
          {f.mode === 'paid' && (
            <>
              <div style={{ display: 'flex', gap: '8px' }}>
                <div style={{ flex: 1 }}><Field label="Fee (₹)"><input style={input} inputMode="numeric" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></Field></div>
                <div style={{ flex: 1 }}><Field label="Period (days)"><input style={input} inputMode="numeric" value={f.days} onChange={e => setF({ ...f, days: e.target.value })} /></Field></div>
              </div>
              <Field label="Free trial days from today" hint="Optional. Leave empty to keep the current paid-until date."><input style={input} inputMode="numeric" value={f.trialDays} onChange={e => setF({ ...f, trialDays: e.target.value })} /></Field>
            </>
          )}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button style={btn()} onClick={save}>Save</button>
            {b.mode === 'paid' && <button style={btn('#185FA5')} onClick={markPaid}>Mark paid (cash/UPI)</button>}
            {b.mode === 'paid' && <button style={ghost} onClick={mkLink}>Create payment link</button>}
            {b.mode === 'paid' && <button style={ghost} onClick={refresh}>Check payment</button>}
          </div>
          {link && (
            <div style={{ fontSize: '12px', marginTop: '10px', wordBreak: 'break-all' }}>
              <a href={link.url} target="_blank" rel="noreferrer" style={{ color: C.main }}>{link.url}</a>
              <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                <button style={ghost} onClick={() => copyText(link.url)}>Copy</button>
                {g.ownerPhone && <a style={{ ...ghost, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={waLink(g.ownerPhone, `FitSense subscription for ${g.name}: ₹${link.amount}. Pay here: ${link.url}`)}>WhatsApp</a>}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AdminLogin({ auth }) {
  const [status, setStatus] = useState(null);
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call('/admin/status', { auth: false }).then(setStatus).catch(e => setMsg(e.message));
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      const d = await call(status.configured ? '/admin/login' : '/admin/setup', { method: 'POST', body: { pin }, auth: false });
      auth.login(d.token, {});
    } catch (err) { setMsg(err.message); }
    setBusy(false);
  };

  return (
    <Shell title="FitSense AI" subtitle="Platform admin">
      <form onSubmit={submit} style={{ ...card, textAlign: 'center' }}>
        <div style={{ fontSize: '40px' }}>🛡️</div>
        <h2 style={{ color: C.main, margin: '8px 0' }}>{status && !status.configured ? 'Create the admin password' : 'Admin login'}</h2>
        <p style={{ color: '#888', fontSize: '13px' }}>
          {status && !status.configured
            ? 'First time: choose a password (8 or more characters, letters and numbers). On an online server, set SUPERADMIN_PIN in the server settings instead.'
            : 'This area is only for the platform owner. Gym owners use their own login.'}
        </p>
        {msg && <div style={errBox}>{msg}</div>}
        <input type="password" autoComplete="current-password" placeholder="Password" value={pin} onChange={e => setPin(e.target.value)}
          style={{ ...input, fontSize: '18px', textAlign: 'center', marginBottom: '10px' }} />
        <button type="submit" disabled={busy || !status || !pin} style={{ ...btn(), width: '100%', padding: '12px' }}>
          {status && !status.configured ? 'Set password' : 'Unlock'}
        </button>
      </form>
    </Shell>
  );
}

function AdminPortal() {
  const auth = useAuth('admin');
  const [gyms, setGyms] = useState([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', code: '', ownerName: '', ownerPhone: '' });
  const [created, setCreated] = useState(null);   // {gym, pin, title}
  const [copied, setCopied] = useState(false);
  const [sum, setSum] = useState(null);

  const load = useCallback(async () => {
    try { setGyms(await call('/admin/gyms')); setError(''); call('/admin/summary').then(setSum).catch(() => {}); } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { if (auth.state === 'open') load(); }, [auth.state, load]);

  if (auth.state === 'loading') return <Shell title="FitSense AI"><div style={{ textAlign: 'center', color: '#888' }}>Loading...</div></Shell>;
  if (auth.state === 'offline') return <Shell title="FitSense AI"><div style={errBox}>Cannot connect to the backend. Is it running?</div></Shell>;
  if (auth.state === 'login') return <AdminLogin auth={auth} />;

  const createGym = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const d = await call('/admin/gyms', { method: 'POST', body: form });
      setCreated({ gym: d.gym, pin: d.ownerPin, title: 'Gym created' });
      setForm({ name: '', code: '', ownerName: '', ownerPhone: '' });
      setShowForm(false);
      load();
    } catch (err) { setError(err.message); }
  };

  const setStatus = async (g, status) => {
    if (status === 'suspended' && !window.confirm(`Suspend ${g.name}? Its owner and members will be logged out and cannot log in.`)) return;
    try { await call(`/admin/gyms/${g.id}`, { method: 'PATCH', body: { status } }); load(); } catch (err) { setError(err.message); }
  };

  const deleteGym = async (g) => {
    const typed = window.prompt(`This permanently deletes ${g.name} with all members, payments and settings. Type the gym code "${g.code}" to confirm:`);
    if (!typed) return;
    try { await call(`/admin/gyms/${g.id}?confirm=${encodeURIComponent(typed.trim().toLowerCase())}`, { method: 'DELETE' }); load(); } catch (err) { setError(err.message); }
  };

  const resetPin = async (g) => {
    if (!window.confirm(`Create a new owner password for ${g.name}? The old password stops working.`)) return;
    try {
      const d = await call(`/admin/gyms/${g.id}/reset-owner-pin`, { method: 'POST' });
      setCreated({ gym: g, pin: d.ownerPin, title: 'New owner password' });
    } catch (err) { setError(err.message); }
  };

  return (
    <Shell title="FitSense AI" subtitle="Platform admin"
      right={<div style={{ display: 'flex', gap: '6px' }}><InstallButton /><button onClick={auth.logout} style={{ ...btn(C.dark), fontSize: '11px', padding: '5px 12px' }}>🔒 Lock</button></div>}>

      {sum && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
          {[['Gyms', sum.gyms], ['Monthly recurring', '₹' + sum.mrr.toLocaleString()], ['Collected this month', '₹' + sum.revenueThisMonth.toLocaleString()], ['Payment due', sum.states.past_due], ['Expired', sum.states.expired]].map(([k, v]) => (
            <div key={k} style={{ ...card, margin: 0, padding: '10px', flex: 1, minWidth: '90px', textAlign: 'center' }}>
              <div style={{ fontWeight: 'bold', color: C.main, fontSize: '16px' }}>{v}</div><div style={{ fontSize: '10px', color: '#888' }}>{k}</div>
            </div>
          ))}
        </div>
      )}
      {sum && !sum.platformPayments && <div style={{ fontSize: '12px', color: '#888', marginBottom: '12px' }}>Online subscription payment is off (set PLATFORM_RAZORPAY_KEY_ID / SECRET on the server). You can still use "Mark paid".</div>}

      {error && <div style={errBox}>{error}</div>}

      {created && (
        <div style={{ ...card, border: `2px solid ${C.main}` }}>
          <h3 style={{ margin: '0 0 8px', color: C.main }}>{created.title}: {created.gym.name}</h3>
          <div style={{ fontSize: '14px', lineHeight: 1.9 }}>
            Gym code: <b>{created.gym.code}</b><br />
            Owner password: <b style={{ fontSize: '20px', letterSpacing: '1px', userSelect: 'all' }}>{created.pin}</b>
          </div>
          <div style={{ fontSize: '12px', color: '#c00', margin: '8px 0' }}>Save this password now — it is shown only once. The owner must change it after the first login.</div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button style={btn()} onClick={async () => { await copyText(credentialsText(created.gym, created.pin)); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Copied!' : 'Copy login details'}</button>
            {created.gym.ownerPhone && (
              <a style={{ ...btn('#25D366'), textDecoration: 'none' }} target="_blank" rel="noreferrer"
                href={waLink(created.gym.ownerPhone, credentialsText(created.gym, created.pin))}>Send on WhatsApp</a>
            )}
            <button style={ghost} onClick={() => setCreated(null)}>Done</button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <h2 style={{ margin: 0, color: C.main, fontSize: '18px' }}>Gyms ({gyms.length})</h2>
        <button style={btn()} onClick={() => setShowForm(v => !v)}>{showForm ? 'Cancel' : '+ New Gym'}</button>
      </div>

      {showForm && (
        <form onSubmit={createGym} style={card}>
          <Field label="Gym name"><input required style={input} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. Iron Pulse Fitness" /></Field>
          <Field label="Gym code" hint="Used to log in (letters, numbers, dashes). Leave empty to create it from the name."><input style={input} value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} placeholder="iron-pulse" /></Field>
          <Field label="Owner name"><input style={input} value={form.ownerName} onChange={e => setForm({ ...form, ownerName: e.target.value })} /></Field>
          <Field label="Owner phone (WhatsApp)"><input style={input} inputMode="numeric" value={form.ownerPhone} onChange={e => setForm({ ...form, ownerPhone: e.target.value })} /></Field>
          <button type="submit" style={btn()}>Create gym</button>
        </form>
      )}

      {gyms.length === 0 && !showForm && <div style={{ ...card, textAlign: 'center', color: '#aaa' }}>No gyms yet. Press "+ New Gym" to add your first client.</div>}

      {gyms.map(g => (
        <div key={g.id} style={{ ...card, padding: '16px', borderLeft: `4px solid ${g.status === 'active' ? C.main : '#ccc'}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <div>
              <div style={{ fontWeight: 'bold', color: C.dark, fontSize: '16px' }}>{g.name}</div>
              <div style={{ fontSize: '12px', color: '#888' }}>Code: <b>{g.code}</b>{g.ownerName ? ` • ${g.ownerName}` : ''}{g.ownerPhone ? ` • ${g.ownerPhone}` : ''}</div>
            </div>
            <Badge bg={g.status === 'active' ? C.soft : '#eee'} fg={g.status === 'active' ? C.dark : '#888'}>{g.status.toUpperCase()}</Badge>
          </div>
          <div style={{ display: 'flex', gap: '8px', margin: '12px 0', flexWrap: 'wrap' }}>
            {[['Members', g.members], ['Active', g.activeMembers], ['Revenue (month)', '₹' + g.monthlyRevenue.toLocaleString()], ['Leads', g.leads]].map(([k, v]) => (
              <div key={k} style={{ background: '#f8f8f8', borderRadius: '8px', padding: '6px 10px', flex: 1, minWidth: '70px', textAlign: 'center' }}>
                <div style={{ fontWeight: 'bold', color: C.main }}>{v}</div><div style={{ fontSize: '10px', color: '#888' }}>{k}</div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
            <Badge bg={g.razorpayReady ? C.soft : '#eee'} fg={g.razorpayReady ? C.dark : '#888'}>Razorpay {g.razorpayReady ? 'ON' : 'off'}</Badge>
            <Badge bg={g.whatsappReady ? C.soft : '#eee'} fg={g.whatsappReady ? C.dark : '#888'}>WhatsApp {g.whatsappReady ? 'ON' : 'off'}</Badge>
          </div>
          <BillingSection g={g} onChanged={load} onError={setError} />
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button style={ghost} onClick={() => resetPin(g)}>Reset owner password</button>
            {g.status === 'active'
              ? <button style={{ ...ghost, color: '#c00' }} onClick={() => setStatus(g, 'suspended')}>Suspend</button>
              : <button style={{ ...ghost, color: C.main }} onClick={() => setStatus(g, 'active')}>Activate</button>}
            <button style={ghost} onClick={() => copyText(portalLinks(g.code).visitor)}>Copy visitor link</button>
            <button style={{ ...ghost, color: '#c00' }} onClick={() => deleteGym(g)}>Delete gym</button>
          </div>
        </div>
      ))}
      <SecurityPanel />
    </Shell>
  );
}

export default AdminPortal;
