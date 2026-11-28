import { useState, useEffect, useCallback } from 'react';
import { API, authFetch, getToken, setToken } from './api';

// Keeps the login state of one portal. `role` is "admin", "owner" or "member".
// state: loading | login | open | offline
export function useAuth(role) {
  const [state, setState] = useState('loading');
  const [me, setMe] = useState(null);

  const check = useCallback(async () => {
    if (!getToken()) { setState('login'); return; }
    try {
      const res = await fetch(`${API}/auth/me`, { headers: { 'X-Auth-Token': getToken() } });
      if (res.ok) {
        const d = await res.json();
        if (d.role === role) { setMe(d); setState('open'); return; }
      }
      setToken('');
      setState('login');
    } catch (e) {
      setState('offline');
    }
  }, [role]);

  useEffect(() => {
    check();
    const lock = () => { setMe(null); setState('login'); };
    window.addEventListener('fitsense-locked', lock);
    return () => window.removeEventListener('fitsense-locked', lock);
  }, [check]);

  const login = (token, data) => { setToken(token); setMe({ role, ...data }); setState('open'); };

  const logout = async () => {
    try { await authFetch(`${API}/auth/logout`, { method: 'POST' }); } catch (e) { /* ignore */ }
    setToken('');
    setMe(null);
    setState('login');
  };

  return { state, me, setMe, login, logout, recheck: check };
}
