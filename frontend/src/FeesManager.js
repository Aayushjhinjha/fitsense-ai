import React, { useState, useEffect, useCallback } from 'react';
import { API, OFFLINE_MSG, authFetch, getJSON, waLink } from './api';

function FeesManager({ gym }) {
  const gymName = (gym && gym.name) || 'the gym';
  const [members, setMembers] = useState([]);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useState('overview');
  const [paymentDone, setPaymentDone] = useState(null);
  const [razorpay, setRazorpay] = useState(false);
  const [links, setLinks] = useState({});      // memberId -> latest payment link
  const [linkBusy, setLinkBusy] = useState(null);
  const [copied, setCopied] = useState(null);

  const load = useCallback(async () => {
    try {
      const [m, s, integ, pl] = await Promise.all([getJSON('/members'), getJSON('/stats'), getJSON('/integrations/status'), getJSON('/payment-links')]);
      setRazorpay(!!integ.razorpay);
      const byMember = {};
      pl.slice().reverse().forEach(l => { byMember[l.memberId] = l; });   // newest wins
      setLinks(byMember);
      setMembers(m.map(x => ({
        id: x.id, name: x.name, phone: x.phone, plan: x.plan, amount: x.amount,
        paid: x.fees === 'paid', paidDate: x.paidDate, expiry: x.expiry, daysLeft: x.daysLeft,
      })));
      setStats(s);
      setError('');
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const totalRevenue = stats ? stats.monthlyRevenue : 0;
  const totalDue = members.filter(m => !m.paid).reduce((sum, m) => sum + m.amount, 0);
  const activeMembers = members.filter(m => m.paid).length;
  const expiringSoon = members.filter(m => m.paid && m.daysLeft <= 7 && m.daysLeft >= 0).length;

  const markPaid = async (memberId) => {
    const m = members.find(x => x.id === memberId);
    if (m && !window.confirm(`Record ₹${m.amount} paid by ${m.name}? Membership will be renewed on the ${m.plan} plan.`)) return;
    try {
      await authFetch(`${API}/members/${memberId}/pay`, { method: 'POST' });
      setPaymentDone(memberId);
      setTimeout(() => setPaymentDone(null), 3000);
      load();
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  };

  const createLink = async (member) => {
    setLinkBusy(member.id);
    try {
      const res = await authFetch(`${API}/members/${member.id}/payment-link`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await res.json();
      if (!res.ok) setError(d.detail || 'Could not create the payment link');
      else { setError(''); setLinks(prev => ({ ...prev, [member.id]: d })); }
    } catch (e) {
      setError(OFFLINE_MSG);
    }
    setLinkBusy(null);
  };

  const checkLink = async (link) => {
    setLinkBusy(link.memberId);
    try {
      const res = await authFetch(`${API}/payment-links/${link.id}/refresh`, { method: 'POST' });
      const d = await res.json();
      if (!res.ok) setError(d.detail || 'Could not check the payment');
      else if (d.status === 'paid') { setPaymentDone(link.memberId); setTimeout(() => setPaymentDone(null), 3000); }
      load();
    } catch (e) {
      setError(OFFLINE_MSG);
    }
    setLinkBusy(null);
  };

  const copyLink = async (link) => {
    try { await navigator.clipboard.writeText(link.url); setCopied(link.id); setTimeout(() => setCopied(null), 2000); } catch (e) { window.prompt('Copy this link:', link.url); }
  };

  const sendLink = (member, link) => {
    window.open(waLink(member.phone, `Hello ${member.name}, please pay your ${gymName} fee of ₹${link.amount} (${link.plan} plan) using this secure link: ${link.url}`), '_blank');
  };

  const sendReminder = (member) => {
    window.open(waLink(member.phone, `Hello ${member.name}, your ${gymName} membership fee (₹${member.amount}) is due or about to expire. Please renew at your earliest convenience.`), '_blank');
  };

  return (
    <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '20px' }}>
      <h2 style={{ color: '#2d6a4f', margin: '0 0 4px', fontSize: '18px' }}>Fees & Payment Manager</h2>
      <p style={{ color: '#888', marginBottom: '16px', fontSize: '13px' }}>Track member fees and record payments</p>
      {error && <div style={{ background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>{error}</div>}

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '16px' }}>
        {[
          { label: 'Collected (This Month)', value: `₹${totalRevenue.toLocaleString()}`, color: '#d8f3dc', textColor: '#1b4332' },
          { label: 'Total Due', value: `₹${totalDue.toLocaleString()}`, color: '#ffe0e0', textColor: '#c00' },
          { label: 'Active Members', value: activeMembers, color: '#e8f4ff', textColor: '#185FA5' },
          { label: 'Expiring Soon', value: expiringSoon, color: '#fff3cd', textColor: '#856404' },
        ].map(stat => (
          <div key={stat.label} style={{ background: stat.color, borderRadius: '10px', padding: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '22px', fontWeight: 'bold', color: stat.textColor }}>{stat.value}</div>
            <div style={{ fontSize: '11px', color: stat.textColor, opacity: 0.8 }}>{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
        {['overview', 'due', 'paid'].map(tab => (
          <button key={tab} onClick={() => setView(tab)}
            style={{ padding: '7px 14px', borderRadius: '20px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: view === tab ? 'bold' : 'normal', background: view === tab ? '#2d6a4f' : '#f0f4f0', color: view === tab ? '#fff' : '#555' }}>
            {tab === 'overview' ? 'All Members' : tab === 'due' ? 'Due Payments' : 'Paid'}
          </button>
        ))}
      </div>

      {/* Payment success message */}
      {paymentDone && (
        <div style={{ padding: '12px', borderRadius: '10px', background: '#d8f3dc', border: '2px solid #2d6a4f', marginBottom: '12px', textAlign: 'center', fontSize: '14px', fontWeight: 'bold', color: '#1b4332' }}>
          Payment recorded successfully!
        </div>
      )}

      {/* Members list */}
      {members
        .filter(m => {
          if (view === 'due') return !m.paid;
          if (view === 'paid') return m.paid;
          return true;
        })
        .map(member => (
          <div key={member.id} style={{ background: '#f8f8f8', borderRadius: '12px', padding: '14px', marginBottom: '10px', border: `1.5px solid ${!member.paid ? '#ffcccc' : member.daysLeft <= 7 ? '#ffe0a0' : '#e0f0e0'}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
              <div>
                <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '14px' }}>{member.name}</div>
                <div style={{ fontSize: '12px', color: '#888' }}>{member.phone} • {member.plan} Plan</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 'bold', fontSize: '16px', color: member.paid ? '#1b4332' : '#c00' }}>₹{member.amount}</div>
                <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '10px', fontWeight: 'bold', background: member.paid ? '#d8f3dc' : '#ffe0e0', color: member.paid ? '#1b4332' : '#c00' }}>
                  {member.paid ? 'PAID' : 'DUE'}
                </span>
              </div>
            </div>

            <div style={{ fontSize: '12px', color: '#888', marginBottom: '8px' }}>
              {member.paid ? `Paid on: ${member.paidDate}` : 'Payment pending'} • Expiry: {member.expiry}
              {member.daysLeft < 0 && <span style={{ color: '#c00', fontWeight: 'bold' }}> (Expired {Math.abs(member.daysLeft)} days ago)</span>}
              {member.daysLeft >= 0 && member.daysLeft <= 7 && <span style={{ color: '#856404', fontWeight: 'bold' }}> (Expires in {member.daysLeft} days!)</span>}
            </div>

            {links[member.id] && links[member.id].status === 'created' && (
              <div style={{ background: '#eef6ff', border: '1px solid #cfe3fa', borderRadius: '8px', padding: '8px 10px', marginBottom: '8px', fontSize: '12px' }}>
                <div style={{ color: '#185FA5', fontWeight: 'bold', marginBottom: '4px' }}>Payment link ready — ₹{links[member.id].amount} ({links[member.id].plan})</div>
                <div style={{ wordBreak: 'break-all', color: '#555', marginBottom: '6px' }}>{links[member.id].url}</div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button onClick={() => copyLink(links[member.id])} style={{ background: '#fff', border: '1px solid #ccc', borderRadius: '6px', padding: '4px 8px', fontSize: '11px', cursor: 'pointer' }}>{copied === links[member.id].id ? 'Copied!' : 'Copy link'}</button>
                  <button onClick={() => sendLink(member, links[member.id])} style={{ background: '#25D366', color: '#fff', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '11px', cursor: 'pointer' }}>Send on WhatsApp</button>
                  <button disabled={linkBusy === member.id} onClick={() => checkLink(links[member.id])} style={{ background: '#fff', border: '1px solid #ccc', borderRadius: '6px', padding: '4px 8px', fontSize: '11px', cursor: 'pointer' }}>Check payment status</button>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: '8px' }}>
              {razorpay && !member.paid && (
                <button disabled={linkBusy === member.id} onClick={() => createLink(member)}
                  style={{ flex: 1, background: '#185FA5', color: '#fff', padding: '8px', borderRadius: '8px', border: 'none', fontSize: '12px', cursor: 'pointer', fontWeight: 'bold' }}>
                  {linkBusy === member.id ? 'Please wait...' : 'Get Payment Link'}
                </button>
              )}
              {!member.paid && (
                <button onClick={() => markPaid(member.id)}
                  style={{ flex: 1, background: '#2d6a4f', color: '#fff', padding: '8px', borderRadius: '8px', border: 'none', fontSize: '12px', cursor: 'pointer', fontWeight: 'bold' }}>
                  Mark as Paid
                </button>
              )}
              <button onClick={() => sendReminder(member)}
                style={{ flex: 1, background: '#f0f4f0', color: '#555', padding: '8px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '12px', cursor: 'pointer' }}>
                WhatsApp Reminder
              </button>
            </div>
          </div>
        ))}

      {members.filter(m => view === 'due' ? !m.paid : view === 'paid' ? m.paid : true).length === 0 && (
        <div style={{ textAlign: 'center', padding: '20px', color: '#aaa', fontSize: '13px' }}>
          No records found
        </div>
      )}
    </div>
  );
}

export default FeesManager;