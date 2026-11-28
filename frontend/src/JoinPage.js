import React, { useState, useEffect } from 'react';
import { call } from './api';
import { Shell, card, errBox, Badge, C } from './ui';
import SalesAgent from './SalesAgent';

// Public page of one gym: plans + AI chatbot (leads go to that gym's owner)
function JoinPage({ code }) {
  const [gym, setGym] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    call(`/public/gym/${encodeURIComponent(code)}`, { auth: false }).then(setGym).catch(e => setError(e.message));
  }, [code]);

  return (
    <Shell title={gym ? gym.name : 'FitSense AI'} subtitle="Join us — ask anything"
      right={<a href="#/" style={{ color: C.light, fontSize: '12px' }}>Member login</a>}>
      {error && <div style={errBox}>{error === 'Gym not found' ? 'We could not find a gym with this code. Please check the code and try again.' : error}</div>}
      {gym && (
        <>
          <div style={card}>
            <h3 style={{ margin: '0 0 10px', color: C.main, fontSize: '16px' }}>Membership plans</h3>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {gym.plans.map(p => <Badge key={p.name} bg="#f0f4f0" fg={C.dark}>{p.name}: ₹{p.amount.toLocaleString()}</Badge>)}
            </div>
            {gym.info && <div style={{ fontSize: '13px', color: '#555', marginTop: '12px', whiteSpace: 'pre-wrap' }}>{gym.info}</div>}
          </div>
          <SalesAgent gym={gym.code} gymName={gym.name} />
        </>
      )}
    </Shell>
  );
}

export default JoinPage;
