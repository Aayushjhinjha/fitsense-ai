import React, { useState } from 'react';
import { call } from './api';
import { useAuth } from './auth';
import { Shell, card, input, btn, errBox, Field, C } from './ui';
import OwnerDashboard from './OwnerDashboard';
import FeesManager from './FeesManager';
import QREntry from './QREntry';
import FaceEntry from './FaceEntry';
import Announcements from './Announcements';
import SettingsPanel from './SettingsPanel';

const TABS = [
  { id: 'dash', label: 'Dashboard', icon: '📊' },
  { id: 'entry', label: 'Gym Entry', icon: '🚪' },
  { id: 'fees', label: 'Fees', icon: '💳' },
  { id: 'news', label: 'News', icon: '📣' },
  { id: 'settings', label: 'Settings', icon: '⚙️' },
];

const lsGet = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

function OwnerLogin({ auth }) {
  const [code, setCode] = useState(lsGet('fitsense_gym_code', ''));
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      const d = await call('/auth/login', { method: 'POST', body: { code, pin }, auth: false });
      lsSet('fitsense_gym_code', code.trim().toLowerCase());
      auth.login(d.token, { gym: d.gym });
    } catch (err) { setMsg(err.message); }
    setBusy(false);
  };

  return (
    <Shell title="FitSense AI" subtitle="Gym owner login">
      <form onSubmit={submit} style={{ ...card, textAlign: 'center' }}>
        <div style={{ fontSize: '40px' }}>📊</div>
        <h2 style={{ color: C.main, margin: '8px 0' }}>Gym owner login</h2>
        <p style={{ color: '#888', fontSize: '13px' }}>Enter the gym code and PIN you received.</p>
        {msg && <div style={errBox}>{msg}</div>}
        <input placeholder="Gym code" autoCapitalize="none" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} style={{ ...input, marginBottom: '10px', textAlign: 'center' }} />
        <input type="password" inputMode="numeric" autoComplete="off" placeholder="PIN" value={pin} onChange={e => setPin(e.target.value)}
          style={{ ...input, fontSize: '18px', textAlign: 'center', letterSpacing: '6px', marginBottom: '10px' }} />
        <button type="submit" disabled={busy || !code || !pin} style={{ ...btn(), width: '100%', padding: '12px' }}>Unlock</button>
        <div style={{ marginTop: '14px', fontSize: '12px' }}><a href="#/" style={{ color: C.main }}>I am a member</a></div>
      </form>
    </Shell>
  );
}

function OwnerPortal() {
  const auth = useAuth('owner');
  const [tab, setTab] = useState(() => { const t = lsGet('fitsense_owner_tab', 'dash'); return TABS.some(x => x.id === t) ? t : 'dash'; });

  if (auth.state === 'loading') return <Shell title="FitSense AI"><div style={{ textAlign: 'center', color: '#888' }}>Loading...</div></Shell>;
  if (auth.state === 'offline') return <Shell title="FitSense AI"><div style={errBox}>Cannot connect to the backend. Is it running?</div></Shell>;
  if (auth.state === 'login') return <OwnerLogin auth={auth} />;

  const gym = auth.me.gym;
  const goTab = (id) => { setTab(id); lsSet('fitsense_owner_tab', id); window.scrollTo(0, 0); };
  const onSaved = (g) => auth.setMe({ role: 'owner', gym: g });

  return (
    <Shell title={gym.name} subtitle={`Owner • code ${gym.code}`} tabs={TABS} tab={tab} onTab={goTab}
      right={<button onClick={auth.logout} style={{ ...btn(C.dark), fontSize: '11px', padding: '5px 12px' }}>🔒 Lock</button>}>
      {gym.pinTemp && (
        <div style={{ background: '#fff3cd', color: '#856404', borderRadius: '10px', padding: '10px 14px', fontSize: '13px', marginBottom: '14px' }}>
          You are using a temporary PIN. <button onClick={() => goTab('settings')} style={{ background: 'none', border: 'none', color: '#856404', textDecoration: 'underline', cursor: 'pointer', fontWeight: 'bold' }}>Change it now</button>
        </div>
      )}
      {tab === 'dash' && <OwnerDashboard gym={gym} />}
      {tab === 'entry' && (<><QREntry /><FaceEntry /></>)}
      {tab === 'fees' && <FeesManager gym={gym} />}
      {tab === 'news' && <Announcements canEdit />}
      {tab === 'settings' && <SettingsPanel gym={gym} onSaved={onSaved} />}
    </Shell>
  );
}

export default OwnerPortal;
