import React, { useState, useEffect } from 'react';
import { btn, C } from './ui';

// Shows "Install app" when the browser allows it (Chrome/Edge/Android). Hidden otherwise.
function InstallButton() {
  const [evt, setEvt] = useState(null);
  useEffect(() => {
    const h = (e) => { e.preventDefault(); setEvt(e); };
    const done = () => setEvt(null);
    window.addEventListener('beforeinstallprompt', h);
    window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('beforeinstallprompt', h); window.removeEventListener('appinstalled', done); };
  }, []);
  if (!evt) return null;
  return (
    <button style={{ ...btn(C.dark), fontSize: '11px', padding: '5px 12px' }}
      onClick={async () => { evt.prompt(); try { await evt.userChoice; } catch (e) { /* ignore */ } setEvt(null); }}>
      ⬇ Install app
    </button>
  );
}

export function LegalLinks() {
  const a = { color: '#2d6a4f', fontSize: '12px', margin: '0 6px' };
  return (
    <div style={{ textAlign: 'center', marginTop: '18px' }}>
      <a style={a} href="privacy.html" target="_blank" rel="noreferrer">Privacy</a>
      <a style={a} href="terms.html" target="_blank" rel="noreferrer">Terms</a>
      <a style={a} href="delete-account.html" target="_blank" rel="noreferrer">Delete account</a>
    </div>
  );
}

export default InstallButton;
