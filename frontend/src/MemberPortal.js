import React, { useState } from 'react';
import { call } from './api';
import { useAuth } from './auth';
import { Shell, card, input, btn, errBox, C } from './ui';
import MemberHome from './MemberHome';
import InstallButton, { LegalLinks } from './InstallButton';
import PlansTab from './PlansTab';
import FormChecker from './FormChecker';
import RepCounter from './RepCounter';
import Announcements from './Announcements';
import SalesAgent from './SalesAgent';

const TABS = [
  { id: 'home', label: 'My Gym', icon: '🏠' },
  { id: 'plans', label: 'Plans', icon: '🥗' },
  { id: 'train', label: 'Train', icon: '🏋️' },
  { id: 'news', label: 'News', icon: '📣' },
  { id: 'chat', label: 'Ask AI', icon: '💬' },
];

const lsGet = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

function MemberLogin({ auth }) {
  const [code, setCode] = useState(lsGet('fitsense_gym_code', ''));
  const [memberId, setMemberId] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [visit, setVisit] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      const d = await call('/member/login', { method: 'POST', body: { code, memberId, pin }, auth: false });
      lsSet('fitsense_gym_code', code.trim().toLowerCase());
      auth.login(d.token, { gym: d.gym, member: d.member, onlinePayment: false });
      auth.recheck();
    } catch (err) { setMsg(err.message); }
    setBusy(false);
  };

  return (
    <Shell title="FitSense AI" subtitle="Member login">
      <form onSubmit={submit} style={{ ...card, textAlign: 'center' }}>
        <div style={{ fontSize: '40px' }}>🏋️</div>
        <h2 style={{ color: C.main, margin: '8px 0' }}>Member login</h2>
        <p style={{ color: '#888', fontSize: '13px' }}>Use the gym code, member ID and PIN your gym gave you.</p>
        {msg && <div style={errBox}>{msg}</div>}
        <input placeholder="Gym code" autoCapitalize="none" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} style={{ ...input, marginBottom: '10px', textAlign: 'center' }} />
        <input placeholder="Member ID (e.g. M001)" autoCapitalize="characters" autoComplete="off" value={memberId} onChange={e => setMemberId(e.target.value)} style={{ ...input, marginBottom: '10px', textAlign: 'center' }} />
        <input type="password" inputMode="numeric" autoComplete="off" placeholder="PIN" value={pin} onChange={e => setPin(e.target.value)}
          style={{ ...input, fontSize: '18px', textAlign: 'center', letterSpacing: '6px', marginBottom: '10px' }} />
        <button type="submit" disabled={busy || !code || !memberId || !pin} style={{ ...btn(), width: '100%', padding: '12px' }}>Log in</button>
      </form>

      <div style={{ ...card, textAlign: 'center' }}>
        <div style={{ fontWeight: 'bold', color: C.dark, marginBottom: '8px' }}>Not a member yet?</div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <input placeholder="Enter a gym code" autoCapitalize="none" value={visit} onChange={e => setVisit(e.target.value)} style={input} />
          <button style={btn()} disabled={!visit.trim()} onClick={() => { window.location.hash = '#/join/' + visit.trim().toLowerCase(); }}>Visit</button>
        </div>
      </div>
      <div style={{ textAlign: 'center', fontSize: '12px' }}><a href="#/owner" style={{ color: C.main }}>Gym owner login</a></div>
      <LegalLinks />
    </Shell>
  );
}

function MemberPortal() {
  const auth = useAuth('member');
  const [tab, setTab] = useState(() => { const t = lsGet('fitsense_member_tab', 'home'); return TABS.some(x => x.id === t) ? t : 'home'; });

  if (auth.state === 'loading') return <Shell title="FitSense AI"><div style={{ textAlign: 'center', color: '#888' }}>Loading...</div></Shell>;
  if (auth.state === 'offline') return <Shell title="FitSense AI"><div style={errBox}>Cannot connect to the backend. Is it running?</div></Shell>;
  if (auth.state === 'login') return <MemberLogin auth={auth} />;

  const { gym, member, onlinePayment } = auth.me;
  const goTab = (id) => { setTab(id); lsSet('fitsense_member_tab', id); window.scrollTo(0, 0); };

  return (
    <Shell title={gym.name} subtitle={`Welcome, ${member.name}!`} tabs={TABS} tab={tab} onTab={goTab}
      right={<div style={{ display: 'flex', gap: '6px' }}><InstallButton /><button onClick={auth.logout} style={{ ...btn(C.dark), fontSize: '11px', padding: '5px 12px' }}>Log out</button></div>}>
      {tab === 'home' && <MemberHome me={member} gym={gym} onlinePayment={!!onlinePayment} refresh={auth.recheck} onDeleted={() => { try { localStorage.removeItem(`fitsense_profile_${gym.code}_${member.id}`); } catch (e) { /* ignore */ } auth.logout(); }} />}
      {tab === 'home' && <LegalLinks />}
      {tab === 'plans' && <PlansTab storageKey={`fitsense_profile_${gym.code}_${member.id}`} />}
      {tab === 'train' && (<><FormChecker /><RepCounter /></>)}
      {tab === 'news' && <Announcements canEdit={false} />}
      {tab === 'chat' && <SalesAgent gym={gym.code} gymName={gym.name} />}
    </Shell>
  );
}

export default MemberPortal;
