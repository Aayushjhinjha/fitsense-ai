import React, { useState, useEffect, useCallback } from 'react';
import { API, OFFLINE_MSG, authFetch, getJSON } from './api';

const STATUS_STYLE = {
  sent: { bg: '#d8f3dc', fg: '#1b4332', label: 'SENT' },
  failed: { bg: '#ffe0e0', fg: '#c00', label: 'FAILED' },
  dry_run: { bg: '#fff3cd', fg: '#856404', label: 'PREVIEW' },
};

function RemindersPanel() {
  const [info, setInfo] = useState(null);
  const [preview, setPreview] = useState([]);
  const [log, setLog] = useState([]);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [i, p, l] = await Promise.all([getJSON('/integrations/status'), getJSON('/reminders/preview'), getJSON('/reminders/log')]);
      setInfo(i); setPreview(p); setLog(l); setError('');
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (dryRun) => {
    setBusy(true); setMsg('');
    try {
      const res = await authFetch(`${API}/reminders/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dryRun }),
      });
      const d = await res.json();
      if (!res.ok) setMsg(d.detail || 'Could not run reminders');
      else if (d.dry_run) setMsg(`Preview only: ${d.dryRun} reminder(s) logged, nothing was sent.`);
      else setMsg(`Done: ${d.sent} sent, ${d.failed} failed.`);
      load();
    } catch (e) {
      setMsg(OFFLINE_MSG);
    }
    setBusy(false);
  };

  const kindLabel = (k) => (k === 'expired' ? 'Membership expired' : 'Expiring soon');

  return (
    <div>
      {error && <div style={{ background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>{error}</div>}

      {info && (
        <div style={{ background: info.whatsapp ? '#d8f3dc' : '#fff3cd', color: info.whatsapp ? '#1b4332' : '#856404', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>
          {info.whatsapp
            ? `WhatsApp is connected. ${info.remindersAuto ? `Reminders go out automatically every day after ${info.reminderHour}:00` : 'Automatic sending is off'} — ${info.daysBefore} days before expiry and after expiry.`
            : 'WhatsApp is not connected yet, so reminders run in preview mode only. Add WHATSAPP_TOKEN and WHATSAPP_PHONE_ID to backend/.env to send for real.'}
        </div>
      )}

      <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#2d6a4f', marginBottom: '8px' }}>Due for a reminder now ({preview.length})</div>
      {preview.length === 0 && <div style={{ textAlign: 'center', color: '#aaa', padding: '14px', fontSize: '13px' }}>Nobody needs a reminder right now</div>}
      {preview.map(p => (
        <div key={p.memberId + p.kind} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f0f0f0', fontSize: '13px' }}>
          <div><b>{p.name}</b> <span style={{ color: '#888', fontSize: '12px' }}>{p.phone}</span></div>
          <div style={{ color: p.kind === 'expired' ? '#c00' : '#856404', fontSize: '12px' }}>{kindLabel(p.kind)} • {p.expiry}</div>
        </div>
      ))}

      <div style={{ display: 'flex', gap: '8px', margin: '14px 0' }}>
        <button disabled={busy} onClick={() => run(true)}
          style={{ flex: 1, background: '#f0f4f0', color: '#555', padding: '9px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '12px', cursor: 'pointer' }}>
          Preview only
        </button>
        <button disabled={busy || !(info && info.whatsapp)} onClick={() => run(false)}
          style={{ flex: 1, background: info && info.whatsapp ? '#2d6a4f' : '#bbb', color: '#fff', padding: '9px', borderRadius: '8px', border: 'none', fontSize: '12px', cursor: 'pointer', fontWeight: 'bold' }}>
          Send WhatsApp reminders now
        </button>
      </div>
      {msg && <div style={{ fontSize: '12px', color: '#1b4332', background: '#eef7ef', borderRadius: '8px', padding: '8px 12px', marginBottom: '12px' }}>{msg}</div>}

      <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#2d6a4f', marginBottom: '8px' }}>Reminder log</div>
      {log.length === 0 && <div style={{ textAlign: 'center', color: '#aaa', padding: '14px', fontSize: '13px' }}>No reminders yet</div>}
      {log.map(r => {
        const st = STATUS_STYLE[r.status] || STATUS_STYLE.dry_run;
        return (
          <div key={r.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
            <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '10px', fontWeight: 'bold', background: st.bg, color: st.fg }}>{st.label}</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#333' }}>{r.name}</div>
              <div style={{ fontSize: '11px', color: '#888' }}>{kindLabel(r.kind)}{r.status === 'failed' ? ` — ${r.detail}` : ''}</div>
            </div>
            <div style={{ fontSize: '11px', color: '#888' }}>{r.ts.slice(5, 16)}</div>
          </div>
        );
      })}
    </div>
  );
}

export default RemindersPanel;
