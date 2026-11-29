import React, { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { call } from './api';
import { card, btn, errBox, okBox, input, Badge, C } from './ui';
import ChangePin from './ChangePin';

// A member's own page: membership, Pay Now, entry QR and attendance
function MemberHome({ me, gym, onlinePayment, refresh, onDeleted }) {
  const m = me;
  const [att, setAtt] = useState(null);
  const [plan, setPlan] = useState(m.plan in Object.fromEntries(gym.plans.map(p => [p.name, 1])) ? m.plan : (gym.plans[0] || {}).name);
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ ok: '', err: '' });
  const [showPin, setShowPin] = useState(false);
  const [showDel, setShowDel] = useState(false);
  const [delPin, setDelPin] = useState('');
  const [delErr, setDelErr] = useState('');

  useEffect(() => { call('/me/attendance').then(setAtt).catch(() => setAtt(null)); }, []);

  const needsPay = m.fees === 'due' || m.daysLeft <= 7;
  const pay = async () => {
    setBusy(true); setMsg({ ok: '', err: '' });
    try {
      const l = await call('/me/payment-link', { method: 'POST', body: { plan } });
      setLink(l);
      window.open(l.url, '_blank', 'noopener');
    } catch (e) { setMsg({ ok: '', err: e.message }); }
    setBusy(false);
  };
  const check = async () => {
    setBusy(true); setMsg({ ok: '', err: '' });
    try {
      const d = await call('/me/payment-link/refresh', { method: 'POST' });
      if (d.link.status === 'paid') { setMsg({ ok: 'Payment received. Your membership is renewed!', err: '' }); setLink(null); refresh(); }
      else setMsg({ ok: '', err: 'Payment not confirmed yet. If you just paid, wait a minute and try again.' });
    } catch (e) { setMsg({ ok: '', err: e.message }); }
    setBusy(false);
  };

  const doDelete = async () => {
    setDelErr('');
    try {
      await call('/me/delete', { method: 'POST', body: { pin: delPin } });
      if (onDeleted) onDeleted();
    } catch (e) { setDelErr(e.message); }
  };

  const active = m.status === 'active';
  return (
    <div>
      <div style={{ ...card, borderLeft: `5px solid ${active ? C.main : '#c00'}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: '12px', color: '#888' }}>Member {m.code}</div>
            <div style={{ fontSize: '20px', fontWeight: 'bold', color: C.dark }}>{m.name}</div>
          </div>
          <Badge bg={active ? C.soft : '#ffe0e0'} fg={active ? C.dark : '#c00'}>{active ? 'ACTIVE' : 'EXPIRED'}</Badge>
        </div>
        <div style={{ display: 'flex', gap: '10px', marginTop: '14px', flexWrap: 'wrap' }}>
          {[['Plan', m.plan], ['Expires', m.expiry], [active ? 'Days left' : 'Expired', active ? m.daysLeft : Math.abs(m.daysLeft) + ' days ago']].map(([k, v]) => (
            <div key={k} style={{ flex: 1, minWidth: '90px', background: '#f8f8f8', borderRadius: '10px', padding: '10px', textAlign: 'center' }}>
              <div style={{ fontWeight: 'bold', color: C.main }}>{v}</div><div style={{ fontSize: '11px', color: '#888' }}>{k}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={card}>
        <h3 style={{ margin: '0 0 8px', color: C.main, fontSize: '16px' }}>Fees & renewal</h3>
        {msg.err && <div style={errBox}>{msg.err}</div>}
        {msg.ok && <div style={okBox}>{msg.ok}</div>}
        {!needsPay && <div style={{ fontSize: '13px', color: '#555' }}>Your fees are paid. You can renew when your membership is about to expire.</div>}
        {needsPay && !onlinePayment && <div style={{ fontSize: '13px', color: '#555' }}>{m.fees === 'due' ? 'Your fees are due.' : 'Your membership expires soon.'} Please pay at the gym front desk.</div>}
        {needsPay && onlinePayment && (
          <div>
            <div style={{ fontSize: '13px', color: m.fees === 'due' ? '#c00' : '#555', marginBottom: '10px' }}>{m.fees === 'due' ? 'Your fees are due.' : 'Your membership expires soon.'} Pay securely online.</div>
            <select value={plan} onChange={e => setPlan(e.target.value)} style={{ ...input, marginBottom: '10px' }}>
              {gym.plans.map(p => <option key={p.name} value={p.name}>{p.name} — ₹{p.amount.toLocaleString()} ({p.days} days)</option>)}
            </select>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button style={btn('#185FA5')} disabled={busy} onClick={pay}>{busy && !link ? 'Please wait...' : 'Pay Now'}</button>
              {link && <button style={btn('#fff', C.main)} disabled={busy} onClick={check}>I have paid — check status</button>}
            </div>
            {link && <div style={{ fontSize: '11px', color: '#888', marginTop: '8px' }}>The payment page opened in a new tab. <a href={link.url} target="_blank" rel="noreferrer" style={{ color: C.main }}>Open it again</a></div>}
          </div>
        )}
      </div>

      <div style={{ ...card, textAlign: 'center' }}>
        <h3 style={{ margin: '0 0 4px', color: C.main, fontSize: '16px' }}>Your entry QR</h3>
        <div style={{ fontSize: '12px', color: '#888', marginBottom: '12px' }}>Show this at the gym entrance</div>
        <div style={{ display: 'inline-block', background: '#fff', padding: '12px', borderRadius: '12px', border: '1px solid #eee' }}>
          <QRCodeSVG value={`FITSENSE:${m.id}:${m.qrToken}`} size={180} fgColor={C.dark} />
        </div>
        {!active && <div style={{ fontSize: '12px', color: '#c00', marginTop: '8px' }}>Entry is denied while your membership is expired.</div>}
      </div>

      <div style={card}>
        <h3 style={{ margin: '0 0 10px', color: C.main, fontSize: '16px' }}>Attendance</h3>
        {!att && <div style={{ color: '#aaa', fontSize: '13px' }}>Loading...</div>}
        {att && (
          <div>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
              {[['This month', att.daysThisMonth + ' days'], ['Total', att.totalDays + ' days']].map(([k, v]) => (
                <div key={k} style={{ flex: 1, background: '#f8f8f8', borderRadius: '10px', padding: '10px', textAlign: 'center' }}>
                  <div style={{ fontWeight: 'bold', color: C.main }}>{v}</div><div style={{ fontSize: '11px', color: '#888' }}>{k}</div>
                </div>
              ))}
            </div>
            {att.visits.length === 0 && <div style={{ color: '#aaa', fontSize: '13px' }}>No visits recorded yet.</div>}
            {att.visits.slice(0, 5).map(v => <div key={v} style={{ fontSize: '12px', color: '#666', padding: '4px 0', borderBottom: '1px solid #f0f0f0' }}>{v.slice(0, 16)}</div>)}
          </div>
        )}
      </div>

      <button onClick={() => setShowPin(v => !v)} style={{ background: 'transparent', border: '1px solid #ccc', color: '#888', padding: '8px 20px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', width: '100%', marginBottom: '16px' }}>
        {showPin ? 'Hide' : 'Change my PIN'}
      </button>
      {showPin && <ChangePin path="/member/change-pin" />}

      <button onClick={() => setShowDel(v => !v)} style={{ background: 'transparent', border: '1px solid #f0b0b0', color: '#c00', padding: '8px 20px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', width: '100%', marginBottom: '16px' }}>
        {showDel ? 'Cancel' : 'Delete my account'}
      </button>
      {showDel && (
        <div style={{ ...card, border: '1px solid #f0b0b0' }}>
          <div style={{ fontSize: '13px', color: '#555', marginBottom: '10px' }}>
            This removes your name, phone, PIN, face data and reminders from {gym.name}. It cannot be undone. Past payment records stay without your name.
          </div>
          {delErr && <div style={errBox}>{delErr}</div>}
          <input type="password" inputMode="numeric" autoComplete="off" placeholder="Enter your PIN to confirm" value={delPin} onChange={e => setDelPin(e.target.value)} style={{ ...input, marginBottom: '10px' }} />
          <button style={btn('#c00')} disabled={!delPin} onClick={() => { if (window.confirm('Delete your account permanently?')) doDelete(); }}>Delete permanently</button>
        </div>
      )}
    </div>
  );
}

export default MemberHome;
