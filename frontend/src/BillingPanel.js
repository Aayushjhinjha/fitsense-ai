import React, { useState, useEffect, useCallback } from 'react';
import { call } from './api';
import { card, btn, errBox, okBox, Badge, C } from './ui';

const STATE = {
  free: ['FREE', '#eee', '#666'], active: ['ACTIVE', C.soft, C.dark],
  past_due: ['PAYMENT DUE', '#fff3cd', '#856404'], expired: ['EXPIRED', '#ffe0e0', '#c00'],
};

// Owner's FitSense subscription: status, pay online, check payment, history
function BillingPanel({ onChange }) {
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState({ ok: '', err: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    call('/gym/billing').then(setD).catch(e => setMsg({ ok: '', err: e.message }));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div style={card}>{msg.err ? <div style={errBox}>{msg.err}</div> : 'Loading...'}</div>;
  const b = d.billing;
  const [label, bg, fg] = STATE[b.state] || STATE.free;

  const pay = async () => {
    setBusy(true); setMsg({ ok: '', err: '' });
    try {
      const l = await call('/gym/billing/payment-link', { method: 'POST' });
      window.open(l.url, '_blank', 'noopener');
      load();
    } catch (e) { setMsg({ ok: '', err: e.message }); }
    setBusy(false);
  };
  const check = async () => {
    setBusy(true); setMsg({ ok: '', err: '' });
    try {
      const r = await call('/gym/billing/refresh', { method: 'POST' });
      if (r.link.status === 'paid') { setMsg({ ok: 'Payment received. Thank you!', err: '' }); load(); if (onChange) onChange(); }
      else setMsg({ ok: '', err: 'Payment not confirmed yet. If you just paid, wait a minute and try again.' });
    } catch (e) { setMsg({ ok: '', err: e.message }); }
    setBusy(false);
  };

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <h3 style={{ margin: 0, color: C.main, fontSize: '16px' }}>FitSense subscription</h3>
        <Badge bg={bg} fg={fg}>{label}</Badge>
      </div>
      {msg.err && <div style={errBox}>{msg.err}</div>}
      {msg.ok && <div style={okBox}>{msg.ok}</div>}
      {b.mode !== 'paid' && <div style={{ fontSize: '13px', color: '#555' }}>Your gym is on a free plan. Nothing to pay.</div>}
      {b.mode === 'paid' && (
        <div>
          <div style={{ fontSize: '13px', color: '#555', lineHeight: 1.7 }}>
            Fee: <b>₹{b.amount.toLocaleString()}</b> for {b.days} days<br />
            Paid until: <b>{b.paidUntil || '-'}</b>
            {b.daysLeft !== null && b.daysLeft >= 0 && <> ({b.daysLeft} days left)</>}
            {b.state === 'past_due' && <div style={{ color: '#856404' }}>Please pay now. Your access will be paused {b.graceDays + Math.min(0, b.daysLeft)} days from now if unpaid.</div>}
            {b.state === 'expired' && <div style={{ color: '#c00' }}>Your subscription has expired. Pay to continue using FitSense.</div>}
          </div>
          {d.online ? (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
              <button style={btn('#185FA5')} disabled={busy} onClick={pay}>{busy ? 'Please wait...' : `Pay ₹${b.amount.toLocaleString()} online`}</button>
              {d.link && <button style={btn('#fff', C.main)} disabled={busy} onClick={check}>I have paid — check status</button>}
            </div>
          ) : (
            <div style={{ fontSize: '12px', color: '#888', marginTop: '10px' }}>Online payment is not set up. Please pay the FitSense team directly and they will update your account.</div>
          )}
          {d.history.length > 0 && (
            <div style={{ marginTop: '14px' }}>
              <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#555', marginBottom: '4px' }}>Payment history</div>
              {d.history.map((h, i) => (
                <div key={i} style={{ fontSize: '12px', color: '#666', padding: '4px 0', borderBottom: '1px solid #f0f0f0' }}>
                  {String(h.paid_on).slice(0, 10)} — ₹{h.amount.toLocaleString()} ({h.days} days, {h.method})
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default BillingPanel;
