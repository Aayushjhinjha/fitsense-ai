import React, { useState, useEffect, useCallback } from 'react';
import { API, OFFLINE_MSG, authFetch, getJSON, waLink } from './api';
import RemindersPanel from './RemindersPanel';

const LEAD_STATUSES = ['new', 'hot', 'warm', 'cold', 'converted'];

const card = { background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '20px' };
const inputStyle = { width: '100%', padding: '10px 14px', borderRadius: '10px', border: '1.5px solid #ddd', fontSize: '13px', outline: 'none', boxSizing: 'border-box' };
const smallBtn = (bg, color = '#fff') => ({ background: bg, color, border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11px', cursor: 'pointer', textDecoration: 'none', display: 'inline-block' });


function OwnerDashboard({ gym }) {
  const gymName = (gym && gym.name) || 'the gym';
  const PLANS = Object.fromEntries(((gym && gym.plans) || []).map(p => [p.name, p.amount]));
  const planNames = Object.keys(PLANS);
  const [created, setCreated] = useState(null);   // login details of a new member / reset PIN
  const [activeTab, setActiveTab] = useState('overview');
  const [searchTerm, setSearchTerm] = useState('');
  const [stats, setStats] = useState(null);
  const [members, setMembers] = useState([]);
  const [leads, setLeads] = useState([]);
  const [activity, setActivity] = useState([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', plan: '', paid: true });
  const [formError, setFormError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [s, m, l, a] = await Promise.all([
        getJSON('/stats'),
        getJSON('/members'),
        getJSON('/leads'),
        getJSON('/activity'),
      ]);
      setStats(s); setMembers(m); setLeads(l); setActivity(a);
      setError('');
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const t = setInterval(loadAll, 10000); // new chatbot leads appear automatically
    return () => clearInterval(t);
  }, [loadAll]);

  const addMember = async (e) => {
    e.preventDefault();
    setFormError('');
    try {
      const res = await authFetch(`${API}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, plan: form.plan || planNames[0] }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(d.detail || 'Could not add member');
        return;
      }
      setCreated({ title: 'Member added', name: d.name, phone: d.phone, code: d.code, pin: d.pin });
      setForm({ name: '', phone: '', plan: '', paid: true });
      setShowForm(false);
      loadAll();
    } catch (err) {
      setFormError(OFFLINE_MSG);
    }
  };

  const safe = async (fn) => {
    try { await fn(); } catch (err) { setError(OFFLINE_MSG); }
  };

  const payMember = async (m) => {
    if (!window.confirm(`Record ₹${PLANS[m.plan]} paid by ${m.name}? Membership will be renewed on the ${m.plan} plan.`)) return;
    await safe(() => authFetch(`${API}/members/${m.id}/pay`, { method: 'POST' }));
    loadAll();
  };

  const resetPin = async (m) => {
    if (!window.confirm(`Create a new login PIN for ${m.name}? The old PIN stops working.`)) return;
    try {
      const res = await authFetch(`${API}/members/${m.id}/reset-pin`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(d.detail || 'Could not reset the PIN'); return; }
      setCreated({ title: 'New PIN created', name: m.name, phone: m.phone, code: m.code, pin: d.pin });
    } catch (err) { setError(OFFLINE_MSG); }
  };

  const loginMessage = (c) => `Hello ${c.name}, welcome to ${gymName}! Your member login — Gym code: ${gym.code}, Member ID: ${c.code}, PIN: ${c.pin}. Open: ${window.location.href.split('#')[0]}`;

  const deleteMember = async (m) => {
    if (!window.confirm(`Delete ${m.name}?`)) return;
    await safe(() => authFetch(`${API}/members/${m.id}`, { method: 'DELETE' }));
    loadAll();
  };

  const setLeadStatus = async (lead, status) => {
    await safe(() => authFetch(`${API}/leads/${lead.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }));
    loadAll();
  };

  const deleteLead = async (lead) => {
    if (!window.confirm(`Delete the lead for ${lead.name}?`)) return;
    await safe(() => authFetch(`${API}/leads/${lead.id}`, { method: 'DELETE' }));
    loadAll();
  };

  const leadToMember = async (lead) => {
    const plan = window.prompt(`Which plan? (${planNames.join(' / ')})`, planNames[0]);
    if (!plan || !PLANS[plan]) { if (plan) alert('Enter a valid plan name'); return; }
    try {
      const res = await authFetch(`${API}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: lead.name, phone: lead.phone, plan, paid: true }),
      });
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        setCreated({ title: 'Lead converted to member', name: d.name, phone: d.phone, code: d.code, pin: d.pin });
        await setLeadStatus(lead, 'converted');
        setActiveTab('members');
      }
    } catch (err) {
      setError(OFFLINE_MSG);
    }
  };

  const filteredMembers = members.filter(m =>
    m.name.toLowerCase().includes(searchTerm.toLowerCase()) || m.phone.includes(searchTerm)
  );
  const dueMembers = members.filter(m => m.fees === 'due');
  const expiringMembers = members.filter(m => m.status === 'active' && m.daysLeft <= 7);
  const convertedCount = leads.filter(l => l.status === 'converted').length;
  const conversion = leads.length ? Math.round((convertedCount / leads.length) * 100) : 0;

  const tabs = ['overview', 'members', 'leads', 'reminders', 'activity'];

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div>
          <h2 style={{ color: '#2d6a4f', margin: '0 0 2px', fontSize: '18px' }}>Gym Owner Dashboard</h2>
          <p style={{ color: '#888', margin: 0, fontSize: '12px' }}>{gymName} — Complete Management</p>
        </div>
        <button onClick={loadAll} style={{ background: error ? '#ffe0e0' : '#d8f3dc', color: error ? '#c00' : '#1b4332', border: 'none', padding: '6px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' }}>
          {error ? 'Offline — Retry' : 'Live • Refresh'}
        </button>
      </div>

      {error && (
        <div style={{ background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>{error}</div>
      )}

      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
        {tabs.map(tab => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            style={{ padding: '7px 14px', borderRadius: '20px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: activeTab === tab ? 'bold' : 'normal', background: activeTab === tab ? '#2d6a4f' : '#f0f4f0', color: activeTab === tab ? '#fff' : '#555', textTransform: 'capitalize' }}>
            {tab}{tab === 'leads' && leads.filter(l => l.status === 'new').length > 0 ? ` (${leads.filter(l => l.status === 'new').length})` : ''}
          </button>
        ))}
      </div>

      {/* ---------- Overview ---------- */}
      {activeTab === 'overview' && stats && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '16px' }}>
            {[
              { label: 'Total Members', value: stats.totalMembers, color: '#e8f4ff', textColor: '#185FA5', sub: `${stats.activeMembers} active` },
              { label: 'Monthly Revenue', value: `₹${stats.monthlyRevenue.toLocaleString()}`, color: '#d8f3dc', textColor: '#1b4332', sub: `₹${stats.totalDue.toLocaleString()} due` },
              { label: "Today's Attendance", value: stats.todayAttendance, color: '#f0e8ff', textColor: '#534AB7', sub: 'members visited' },
              { label: 'New Enquiries', value: stats.newEnquiries, color: '#fff3cd', textColor: '#856404', sub: 'last 7 days' },
            ].map(stat => (
              <div key={stat.label} style={{ background: stat.color, borderRadius: '12px', padding: '14px', textAlign: 'center' }}>
                <div style={{ fontSize: '26px', fontWeight: 'bold', color: stat.textColor }}>{stat.value}</div>
                <div style={{ fontSize: '11px', fontWeight: 'bold', color: stat.textColor }}>{stat.label}</div>
                <div style={{ fontSize: '10px', color: stat.textColor, opacity: 0.7, marginTop: '2px' }}>{stat.sub}</div>
              </div>
            ))}
          </div>

          {stats.totalMembers === 0 && (
            <div style={{ background: '#f8f8f8', borderRadius: '10px', padding: '16px', textAlign: 'center', color: '#666', fontSize: '13px', marginBottom: '14px' }}>
              No members yet. Go to the <b>Members</b> tab and add your first member.
            </div>
          )}

          <div style={{ background: '#fff3cd', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px' }}>
            <div style={{ fontWeight: 'bold', color: '#856404', fontSize: '13px' }}>Memberships Expiring Soon ({expiringMembers.length})</div>
            <div style={{ fontSize: '12px', color: '#856404', opacity: 0.8, marginBottom: expiringMembers.length ? '8px' : 0 }}>
              {expiringMembers.length ? 'Expiring in the next 7 days' : 'None'}
            </div>
            {expiringMembers.map(m => (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', fontSize: '12px', color: '#5c4400' }}>
                <span>{m.name} — {m.daysLeft} din bache</span>
                <a style={smallBtn('#25D366')} target="_blank" rel="noreferrer"
                  href={waLink(m.phone, `Hello ${m.name}, your ${gymName} membership expires in ${m.daysLeft} days. Please contact us to renew.`)}>
                  WhatsApp
                </a>
              </div>
            ))}
          </div>

          <div style={{ background: '#ffe0e0', borderRadius: '10px', padding: '12px 14px' }}>
            <div style={{ fontWeight: 'bold', color: '#c00', fontSize: '13px' }}>Pending Payments ({dueMembers.length})</div>
            <div style={{ fontSize: '12px', color: '#c00', opacity: 0.8, marginBottom: dueMembers.length ? '8px' : 0 }}>
              {dueMembers.length ? `₹${stats.totalDue.toLocaleString()} pending` : 'Nothing due'}
            </div>
            {dueMembers.map(m => (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', fontSize: '12px', color: '#800' }}>
                <span>{m.name} — ₹{m.amount.toLocaleString()}</span>
                <span style={{ display: 'flex', gap: '6px' }}>
                  <a style={smallBtn('#25D366')} target="_blank" rel="noreferrer"
                    href={waLink(m.phone, `Hello ${m.name}, your ${gymName} fee of ₹${m.amount} is pending. Please pay at your earliest convenience.`)}>
                    WhatsApp
                  </a>
                  <button style={smallBtn('#2d6a4f')} onClick={() => payMember(m)}>Paid</button>
                </span>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: '8px', marginTop: '14px', flexWrap: 'wrap' }}>
            {[
              { label: 'Total Leads', value: leads.length },
              { label: 'Converted', value: convertedCount },
              { label: 'Conversion', value: conversion + '%' },
            ].map(item => (
              <div key={item.label} style={{ background: '#f8f8f8', borderRadius: '8px', padding: '8px 12px', flex: '1', minWidth: '70px', textAlign: 'center' }}>
                <div style={{ fontWeight: 'bold', color: '#2d6a4f', fontSize: '16px' }}>{item.value}</div>
                <div style={{ fontSize: '10px', color: '#888' }}>{item.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ---------- Members ---------- */}
      {activeTab === 'members' && (
        <div>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
            <input placeholder="Search by name or phone..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} style={inputStyle} />
            <button onClick={() => setShowForm(v => !v)} style={{ ...smallBtn('#2d6a4f'), padding: '0 16px', fontSize: '12px', whiteSpace: 'nowrap' }}>
              {showForm ? 'Cancel' : '+ Add Member'}
            </button>
          </div>

          {showForm && (
            <form onSubmit={addMember} style={{ background: '#f0f4f0', borderRadius: '12px', padding: '14px', marginBottom: '14px', display: 'grid', gap: '10px' }}>
              <input required placeholder="Member name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} style={inputStyle} />
              <input required placeholder="Phone (10 digit)" inputMode="numeric" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} style={inputStyle} />
              <select value={form.plan || planNames[0]} onChange={e => setForm({ ...form, plan: e.target.value })} style={inputStyle}>
                {Object.entries(PLANS).map(([p, amt]) => <option key={p} value={p}>{p} — ₹{amt.toLocaleString()}</option>)}
              </select>
              <label style={{ fontSize: '13px', color: '#444' }}>
                <input type="checkbox" checked={form.paid} onChange={e => setForm({ ...form, paid: e.target.checked })} /> Fees paid now
              </label>
              {formError && <div style={{ color: '#c00', fontSize: '12px' }}>{formError}</div>}
              <button type="submit" style={{ ...smallBtn('#2d6a4f'), padding: '10px', fontSize: '13px' }}>Save Member</button>
            </form>
          )}

          {created && (
            <div style={{ background: '#eef7ef', border: '2px solid #2d6a4f', borderRadius: '12px', padding: '14px', marginBottom: '14px' }}>
              <div style={{ fontWeight: 'bold', color: '#1b4332', marginBottom: '6px' }}>{created.title}: {created.name}</div>
              <div style={{ fontSize: '13px', lineHeight: 1.8 }}>
                Gym code: <b>{gym.code}</b><br />Member ID: <b>{created.code}</b><br />PIN: <b style={{ fontSize: '18px', letterSpacing: '3px' }}>{created.pin}</b>
              </div>
              <div style={{ fontSize: '11px', color: '#c00', margin: '6px 0 10px' }}>The PIN is shown only now. Share it with the member (they can change it later).</div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <a style={smallBtn('#25D366')} target="_blank" rel="noreferrer" href={waLink(created.phone, loginMessage(created))}>Send on WhatsApp</a>
                <button style={smallBtn('#f0f0f0', '#555')} onClick={() => setCreated(null)}>Done</button>
              </div>
            </div>
          )}
          <div style={{ fontSize: '12px', color: '#888', marginBottom: '10px' }}>{filteredMembers.length} members found</div>
          {filteredMembers.length === 0 && !showForm && (
            <div style={{ textAlign: 'center', color: '#aaa', padding: '20px', fontSize: '13px' }}>No members found</div>
          )}
          {filteredMembers.map(member => (
            <div key={member.id} style={{ background: '#f8f8f8', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px', borderLeft: `3px solid ${member.status === 'active' ? '#2d6a4f' : '#ccc'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                <div>
                  <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '14px' }}>{member.name} <span style={{ color: '#aaa', fontWeight: 'normal', fontSize: '11px' }}>{member.code}</span></div>
                  <div style={{ fontSize: '12px', color: '#888' }}>{member.phone} • {member.plan} • ₹{member.amount.toLocaleString()}</div>
                  <div style={{ fontSize: '11px', color: '#888', marginTop: '2px' }}>Joined: {member.joined} • Expiry: {member.expiry}</div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-end' }}>
                  <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '10px', fontWeight: 'bold', background: member.status === 'active' ? '#d8f3dc' : '#eee', color: member.status === 'active' ? '#1b4332' : '#888' }}>
                    {member.status.toUpperCase()}
                  </span>
                  <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '10px', fontWeight: 'bold', background: member.fees === 'paid' ? '#d8f3dc' : '#ffe0e0', color: member.fees === 'paid' ? '#1b4332' : '#c00' }}>
                    {member.fees.toUpperCase()}
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' }}>
                <button style={smallBtn('#2d6a4f')} onClick={() => payMember(member)}>
                  {member.fees === 'due' ? 'Record Payment / Renew' : 'Renew'}
                </button>
                <a style={smallBtn('#25D366')} target="_blank" rel="noreferrer"
                  href={waLink(member.phone, `Hello ${member.name}, this is a message from ${gymName}.`)}>WhatsApp</a>
                <button style={smallBtn('#f0f0f0', '#555')} onClick={() => resetPin(member)}>{member.hasPin ? 'Reset PIN' : 'Create PIN'}</button>
                <button style={smallBtn('#f0f0f0', '#c00')} onClick={() => deleteMember(member)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ---------- Leads ---------- */}
      {activeTab === 'leads' && (
        <div>
          <div style={{ fontSize: '12px', color: '#888', marginBottom: '10px' }}>
            Leads from the AI Sales Agent (chatbot) appear here automatically. {leads.length} leads • {conversion}% converted
          </div>
          {leads.length === 0 && (
            <div style={{ textAlign: 'center', color: '#aaa', padding: '20px', fontSize: '13px' }}>
              No leads yet. Give a name + phone number in the chatbot and the lead will show up here.
            </div>
          )}
          {leads.map(lead => (
            <div key={lead.id} style={{ background: '#f8f8f8', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px', borderLeft: `3px solid ${lead.status === 'hot' ? '#c00' : lead.status === 'warm' ? '#f4a261' : lead.status === 'converted' ? '#2d6a4f' : '#ccc'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                <div>
                  <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '14px' }}>{lead.name}</div>
                  <div style={{ fontSize: '12px', color: '#888' }}>{lead.phone} • {lead.created.slice(0, 16)}</div>
                  {lead.note && <div style={{ fontSize: '11px', color: '#999', marginTop: '4px', fontStyle: 'italic' }}>"{lead.note.slice(0, 120)}"</div>}
                </div>
                <select value={lead.status} onChange={e => setLeadStatus(lead, e.target.value)}
                  style={{ padding: '4px 8px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '11px', textTransform: 'capitalize' }}>
                  {LEAD_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' }}>
                <a style={smallBtn('#25D366')} target="_blank" rel="noreferrer"
                  href={waLink(lead.phone, `Hello ${lead.name}, this is ${gymName}. You had enquired about a membership.`)}>WhatsApp</a>
                <a style={smallBtn('#185FA5')} href={`tel:${lead.phone}`}>Call</a>
                {lead.status !== 'converted' && <button style={smallBtn('#2d6a4f')} onClick={() => leadToMember(lead)}>Member Banao</button>}
                <button style={smallBtn('#f0f0f0', '#c00')} onClick={() => deleteLead(lead)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ---------- Reminders ---------- */}
      {activeTab === 'reminders' && <RemindersPanel />}

      {/* ---------- Activity ---------- */}
      {activeTab === 'activity' && (
        <div>
          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#2d6a4f', marginBottom: '10px' }}>Recent Activity</div>
          {activity.length === 0 && <div style={{ textAlign: 'center', color: '#aaa', padding: '20px', fontSize: '13px' }}>No activity yet</div>}
          {activity.map((a, i) => {
            const meta = {
              entry: { icon: '✓', label: 'Gym entry', bg: '#d8f3dc', fg: '#1b4332' },
              payment: { icon: '₹', label: 'Payment received', bg: '#e8f4ff', fg: '#185FA5' },
              new: { icon: '+', label: 'New member joined', bg: '#fff3cd', fg: '#856404' },
              lead: { icon: '?', label: 'New enquiry (chatbot)', bg: '#f0e8ff', fg: '#534AB7' },
            }[a.type] || { icon: '•', label: a.type, bg: '#eee', fg: '#555' };
            return (
              <div key={i} style={{ display: 'flex', gap: '12px', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid #f0f0f0' }}>
                <div style={{ width: '32px', height: '32px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: '14px', background: meta.bg, color: meta.fg, flexShrink: 0 }}>{meta.icon}</div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 'bold', color: '#333', fontSize: '13px' }}>{a.name}</div>
                  <div style={{ fontSize: '11px', color: '#888' }}>{meta.label}</div>
                </div>
                <div style={{ fontSize: '12px', color: '#888' }}>{a.ts.slice(5, 16)}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default OwnerDashboard;
