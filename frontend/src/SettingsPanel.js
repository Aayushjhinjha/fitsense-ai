import React, { useState } from 'react';
import { call, API } from './api';
import { card, input, btn, ghost, errBox, okBox, Field, Badge, copyText } from './ui';
import ChangePin from './ChangePin';

// Gym settings: profile, plans, Razorpay and WhatsApp. Secrets are never shown again after saving.
function SettingsPanel({ gym, onSaved }) {
  const [profile, setProfile] = useState({ name: gym.name, info: gym.info || '', ownerName: gym.ownerName || '', ownerPhone: gym.ownerPhone || '' });
  const [plans, setPlans] = useState(gym.plans.map(p => ({ ...p })));
  const [rz, setRz] = useState({ razorpayKeyId: gym.razorpay.keyId, razorpayKeySecret: '', razorpayWebhookSecret: '' });
  const [wa, setWa] = useState({ whatsappToken: '', whatsappPhoneId: gym.whatsapp.phoneId, waTemplateExpiring: gym.whatsapp.templateExpiring, waTemplateExpired: gym.whatsapp.templateExpired, waLang: gym.whatsapp.lang });
  const [msg, setMsg] = useState({ section: '', ok: '', err: '' });

  const save = async (section, body) => {
    setMsg({ section, ok: '', err: '' });
    try {
      const g = await call('/gym/settings', { method: 'PUT', body });
      onSaved(g);
      setRz(r => ({ ...r, razorpayKeySecret: '', razorpayWebhookSecret: '' }));
      setWa(w => ({ ...w, whatsappToken: '' }));
      setMsg({ section, ok: 'Saved', err: '' });
    } catch (e) {
      setMsg({ section, ok: '', err: e.message });
    }
  };

  const Msg = ({ s }) => msg.section === s ? (msg.err ? <div style={errBox}>{msg.err}</div> : msg.ok ? <div style={okBox}>{msg.ok}</div> : null) : null;
  const webhookUrl = `${API}/razorpay/webhook/${gym.code}`;
  const setPlan = (i, k, v) => setPlans(plans.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const h3 = { margin: '0 0 12px', color: '#2d6a4f', fontSize: '16px' };

  return (
    <div>
      <div style={card}>
        <h3 style={h3}>Gym profile</h3>
        <Msg s="profile" />
        <Field label="Gym name"><input style={input} value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })} /></Field>
        <Field label="About your gym (used by the AI chatbot)" hint="Timings, facilities, address, offers, free trial. The chatbot only answers from this text and your plans.">
          <textarea style={{ ...input, minHeight: '90px' }} value={profile.info} onChange={e => setProfile({ ...profile, info: e.target.value })} />
        </Field>
        <Field label="Owner name"><input style={input} value={profile.ownerName} onChange={e => setProfile({ ...profile, ownerName: e.target.value })} /></Field>
        <Field label="Owner phone"><input style={input} inputMode="numeric" value={profile.ownerPhone} onChange={e => setProfile({ ...profile, ownerPhone: e.target.value })} /></Field>
        <button style={btn()} onClick={() => save('profile', profile)}>Save profile</button>
      </div>

      <div style={card}>
        <h3 style={h3}>Membership plans</h3>
        <Msg s="plans" />
        {plans.map((p, i) => (
          <div key={i} style={{ display: 'flex', gap: '6px', marginBottom: '8px', alignItems: 'center' }}>
            <input style={{ ...input, flex: 2 }} placeholder="Plan name" value={p.name} onChange={e => setPlan(i, 'name', e.target.value)} />
            <input style={{ ...input, flex: 1 }} placeholder="Days" inputMode="numeric" value={p.days} onChange={e => setPlan(i, 'days', e.target.value)} />
            <input style={{ ...input, flex: 1 }} placeholder="₹" inputMode="numeric" value={p.amount} onChange={e => setPlan(i, 'amount', e.target.value)} />
            <button style={{ ...ghost, color: '#c00' }} onClick={() => setPlans(plans.filter((_, j) => j !== i))} aria-label="Remove plan">✕</button>
          </div>
        ))}
        <div style={{ fontSize: '11px', color: '#999', marginBottom: '10px' }}>Columns: name, number of days, price in ₹. Members already on a renamed or removed plan must be moved to a current plan when they renew.</div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button style={ghost} onClick={() => plans.length < 8 && setPlans([...plans, { name: '', days: 30, amount: 1000 }])}>+ Add plan</button>
          <button style={btn()} onClick={() => save('plans', { plans })}>Save plans</button>
        </div>
      </div>

      <div style={card}>
        <h3 style={h3}>Online payments (Razorpay) <Badge bg={gym.razorpay.hasSecret && gym.razorpay.keyId ? '#d8f3dc' : '#eee'} fg={gym.razorpay.hasSecret && gym.razorpay.keyId ? '#1b4332' : '#888'}>{gym.razorpay.hasSecret && gym.razorpay.keyId ? 'CONNECTED' : 'NOT CONNECTED'}</Badge></h3>
        <div style={{ fontSize: '12px', color: '#777', marginBottom: '10px' }}>Use your own Razorpay account so member payments go straight to you. Start with Test keys.</div>
        <Msg s="razorpay" />
        <Field label="Key ID"><input style={input} autoComplete="off" value={rz.razorpayKeyId} onChange={e => setRz({ ...rz, razorpayKeyId: e.target.value })} placeholder="rzp_test_..." /></Field>
        <Field label="Key secret" hint={gym.razorpay.hasSecret ? 'A secret is saved. Leave empty to keep it.' : ''}><input style={input} type="password" autoComplete="new-password" value={rz.razorpayKeySecret} onChange={e => setRz({ ...rz, razorpayKeySecret: e.target.value })} /></Field>
        <Field label="Webhook secret (optional, recommended online)" hint={gym.razorpay.hasWebhookSecret ? 'A webhook secret is saved. Leave empty to keep it.' : ''}><input style={input} type="password" autoComplete="new-password" value={rz.razorpayWebhookSecret} onChange={e => setRz({ ...rz, razorpayWebhookSecret: e.target.value })} /></Field>
        <div style={{ fontSize: '11px', color: '#777', marginBottom: '10px', wordBreak: 'break-all' }}>
          Webhook URL for your Razorpay dashboard (event <b>payment_link.paid</b>):<br /><b>{webhookUrl}</b>{' '}
          <button style={{ ...ghost, padding: '2px 8px' }} onClick={() => copyText(webhookUrl)}>Copy</button>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button style={btn()} onClick={() => save('razorpay', rz)}>Save Razorpay</button>
          <button style={{ ...ghost, color: '#c00' }} onClick={() => window.confirm('Remove the saved Razorpay keys?') && save('razorpay', { clear: ['razorpay'] })}>Remove</button>
        </div>
      </div>

      <div style={card}>
        <h3 style={h3}>WhatsApp reminders <Badge bg={gym.whatsapp.hasToken && gym.whatsapp.phoneId ? '#d8f3dc' : '#eee'} fg={gym.whatsapp.hasToken && gym.whatsapp.phoneId ? '#1b4332' : '#888'}>{gym.whatsapp.hasToken && gym.whatsapp.phoneId ? 'CONNECTED' : 'NOT CONNECTED'}</Badge></h3>
        <div style={{ fontSize: '12px', color: '#777', marginBottom: '10px' }}>Uses your WhatsApp Business (Cloud API). Templates must be approved by Meta first.</div>
        <Msg s="whatsapp" />
        <Field label="Access token" hint={gym.whatsapp.hasToken ? 'A token is saved. Leave empty to keep it.' : ''}><input style={input} type="password" autoComplete="new-password" value={wa.whatsappToken} onChange={e => setWa({ ...wa, whatsappToken: e.target.value })} /></Field>
        <Field label="Phone number ID"><input style={input} value={wa.whatsappPhoneId} onChange={e => setWa({ ...wa, whatsappPhoneId: e.target.value })} /></Field>
        <Field label="Template: membership expiring"><input style={input} value={wa.waTemplateExpiring} onChange={e => setWa({ ...wa, waTemplateExpiring: e.target.value })} /></Field>
        <Field label="Template: membership expired"><input style={input} value={wa.waTemplateExpired} onChange={e => setWa({ ...wa, waTemplateExpired: e.target.value })} /></Field>
        <Field label="Template language code" hint="e.g. en, en_US, hi"><input style={input} value={wa.waLang} onChange={e => setWa({ ...wa, waLang: e.target.value })} /></Field>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button style={btn()} onClick={() => save('whatsapp', wa)}>Save WhatsApp</button>
          <button style={{ ...ghost, color: '#c00' }} onClick={() => window.confirm('Remove the saved WhatsApp credentials?') && save('whatsapp', { clear: ['whatsapp'] })}>Remove</button>
        </div>
      </div>

      <ChangePin path="/auth/change" secret />
    </div>
  );
}

export default SettingsPanel;
