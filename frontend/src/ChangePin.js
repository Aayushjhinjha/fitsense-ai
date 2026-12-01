import React, { useState } from 'react';
import { call } from './api';
import { card, input, btn, errBox, okBox, Field } from './ui';

// path: "/auth/change" (gym owner) or "/member/change-pin" (member)
function ChangePin({ path, secret = false }) {
  const word = secret ? 'password' : 'PIN';
  const [old, setOld] = useState('');
  const [nw, setNw] = useState('');
  const [msg, setMsg] = useState({ ok: '', err: '' });
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await call(path, { method: 'POST', body: { old, new: nw } });
      setMsg({ ok: secret ? 'Password changed' : 'PIN changed', err: '' });
      setOld(''); setNw('');
    } catch (err) {
      setMsg({ ok: '', err: err.message });
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} style={card}>
      <h3 style={{ margin: '0 0 12px', color: '#2d6a4f', fontSize: '16px' }}>Change {word}</h3>
      {msg.err && <div style={errBox}>{msg.err}</div>}
      {msg.ok && <div style={okBox}>{msg.ok}</div>}
      <Field label={`Current ${word}`}><input type="password" inputMode={secret ? 'text' : 'numeric'} autoComplete="off" value={old} onChange={e => setOld(e.target.value)} style={input} /></Field>
      <Field label={`New ${word}`} hint={secret ? '8 or more characters, with letters and numbers' : '4 to 8 digits'}><input type="password" inputMode={secret ? 'text' : 'numeric'} autoComplete="new-password" value={nw} onChange={e => setNw(e.target.value)} style={input} /></Field>
      <button type="submit" disabled={busy || !old || !nw} style={btn()}>Change {word}</button>
    </form>
  );
}

export default ChangePin;
