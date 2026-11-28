import React, { useState, useEffect, useCallback } from 'react';
import { call } from './api';
import { card, input, btn, errBox, Field, Badge } from './ui';

// Gym announcements / offers. Owners can post and delete; members only read.
function Announcements({ canEdit }) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ title: '', body: '', pinned: false });
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try { setItems(await call('/announcements')); setError(''); } catch (e) { setError(e.message); }
    setLoaded(true);
  }, []);
  useEffect(() => { load(); }, [load]);

  const post = async (e) => {
    e.preventDefault();
    try {
      await call('/announcements', { method: 'POST', body: form });
      setForm({ title: '', body: '', pinned: false });
      load();
    } catch (err) { setError(err.message); }
  };

  const remove = async (a) => {
    if (!window.confirm(`Delete "${a.title}"?`)) return;
    try { await call(`/announcements/${a.id}`, { method: 'DELETE' }); load(); } catch (err) { setError(err.message); }
  };

  return (
    <div>
      {error && <div style={errBox}>{error}</div>}
      {canEdit && (
        <form onSubmit={post} style={card}>
          <h3 style={{ margin: '0 0 12px', color: '#2d6a4f', fontSize: '16px' }}>New announcement</h3>
          <Field label="Title"><input required style={input} maxLength={80} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Diwali offer: 20% off on annual plans" /></Field>
          <Field label="Message"><textarea required style={{ ...input, minHeight: '70px' }} maxLength={1000} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} /></Field>
          <label style={{ fontSize: '13px', color: '#444', display: 'block', marginBottom: '12px' }}>
            <input type="checkbox" checked={form.pinned} onChange={e => setForm({ ...form, pinned: e.target.checked })} /> Pin to the top
          </label>
          <button type="submit" style={btn()}>Post to all members</button>
        </form>
      )}
      {loaded && items.length === 0 && <div style={{ ...card, textAlign: 'center', color: '#aaa' }}>{canEdit ? 'No announcements yet. Members will see what you post here.' : 'No announcements from your gym yet.'}</div>}
      {items.map(a => (
        <div key={a.id} style={{ ...card, padding: '14px 16px', borderLeft: `4px solid ${a.pinned ? '#f4a261' : '#2d6a4f'}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'flex-start' }}>
            <div style={{ fontWeight: 'bold', color: '#1b4332' }}>{a.pinned ? '📌 ' : ''}{a.title}</div>
            {canEdit && <button onClick={() => remove(a)} style={{ background: '#f0f0f0', color: '#c00', border: 'none', borderRadius: '6px', padding: '3px 8px', fontSize: '11px', cursor: 'pointer' }}>Delete</button>}
          </div>
          <div style={{ fontSize: '13px', color: '#555', margin: '6px 0', whiteSpace: 'pre-wrap' }}>{a.body}</div>
          <div style={{ fontSize: '11px', color: '#aaa' }}>{a.created.slice(0, 16)} {a.pinned && <Badge bg="#fff3cd" fg="#856404">PINNED</Badge>}</div>
        </div>
      ))}
    </div>
  );
}

export default Announcements;
