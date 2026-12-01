import React, { useState, useEffect, useCallback } from 'react';
import { API, authFetch, call } from './api';
import { card, btn, ghost, errBox, okBox, C } from './ui';
import ChangePin from './ChangePin';

const LABELS = {
  admin_login: 'Admin login', admin_login_failed: 'Admin login FAILED', owner_login: 'Owner login', owner_login_failed: 'Owner login FAILED',
  member_login_failed: 'Member login FAILED', gym_created: 'Gym created', gym_suspended: 'Gym suspended', gym_active: 'Gym activated',
  gym_deleted: 'Gym deleted', owner_password_reset: 'Owner password reset', owner_password_changed: 'Owner password changed',
  owner_keys_changed: 'Payment/WhatsApp keys changed', subscription_marked_paid: 'Subscription marked paid',
  member_self_deleted: 'Member deleted own account', backup_downloaded: 'Backup downloaded',
};

// Admin only: download a database backup and read the security log
function SecurityPanel() {
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState([]);
  const [backups, setBackups] = useState([]);
  const [msg, setMsg] = useState({ ok: '', err: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLog(await call('/admin/audit?limit=60'));
      setBackups(await call('/admin/backups'));
    } catch (e) { setMsg({ ok: '', err: e.message }); }
  }, []);
  useEffect(() => { if (open) load(); }, [open, load]);

  const download = async () => {
    setBusy(true); setMsg({ ok: '', err: '' });
    try {
      const res = await authFetch(`${API}/admin/backup/download`);
      if (!res.ok) throw new Error('Backup failed');
      const name = (res.headers.get('content-disposition') || '').match(/filename="?([^";]+)"?/);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name ? name[1] : 'fitsense-backup.db';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      setMsg({ ok: 'Backup downloaded. Keep it somewhere safe (it contains member data).', err: '' });
      load();
    } catch (e) { setMsg({ ok: '', err: e.message }); }
    setBusy(false);
  };

  return (
    <div style={{ ...card, marginTop: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, color: C.main, fontSize: '16px' }}>🔒 Security and backups</h3>
        <button style={ghost} onClick={() => setOpen(v => !v)}>{open ? 'Close' : 'Open'}</button>
      </div>
      {open && (
        <div style={{ marginTop: '12px' }}>
          {msg.err && <div style={errBox}>{msg.err}</div>}
          {msg.ok && <div style={okBox}>{msg.ok}</div>}
          <div style={{ fontSize: '13px', color: '#555', marginBottom: '8px' }}>
            The server saves a backup every day (last {backups.length} kept on the server). Download one regularly so you also have a copy outside the server.
          </div>
          <button style={btn('#185FA5')} disabled={busy} onClick={download}>{busy ? 'Preparing...' : 'Download backup now'}</button>
          <div style={{ marginTop: '16px' }}><ChangePin path="/admin/change" secret /></div>
          <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#555', margin: '16px 0 6px' }}>Security log (latest first)</div>
          {log.length === 0 && <div style={{ fontSize: '12px', color: '#888' }}>Nothing yet.</div>}
          {log.map(r => (
            <div key={r.id} style={{ fontSize: '12px', padding: '5px 0', borderBottom: '1px solid #f0f0f0', color: r.action.includes('failed') ? '#c00' : '#555' }}>
              <b>{LABELS[r.action] || r.action}</b>{r.detail ? ` — ${r.detail}` : ''}
              <div style={{ color: '#999' }}>{r.ts}{r.ip ? ` • IP ${r.ip}` : ''}{r.gym_id ? ` • gym #${r.gym_id}` : ''}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default SecurityPanel;
