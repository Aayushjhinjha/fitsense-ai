// Backend address. For online deployment set REACT_APP_API_URL (e.g. https://my-backend.onrender.com) when building the frontend.
export const API = (process.env.REACT_APP_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
export const OFFLINE_MSG = 'Cannot connect to the backend. Is the backend (uvicorn) running in its terminal?';

// Each portal (member / owner / admin) keeps its own login token, so opening one portal never logs you out of another.
const roleFromHash = () => {
  const h = window.location.hash.replace(/^#\/?/, '');
  return h === 'admin' ? 'admin' : h === 'owner' ? 'owner' : 'member';
};
const tokenKey = () => 'fitsense_token_' + roleFromHash();

export const getToken = () => {
  try { return sessionStorage.getItem(tokenKey()) || ''; } catch (e) { return ''; }
};

export const setToken = (t) => {
  try {
    if (t) sessionStorage.setItem(tokenKey(), t);
    else sessionStorage.removeItem(tokenKey());
  } catch (e) { /* ignore */ }
};

// For logged-in (protected) endpoints. Logs out automatically when the session expires.
export async function authFetch(url, options = {}) {
  const headers = { ...(options.headers || {}), 'X-Auth-Token': getToken() };
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    setToken('');
    window.dispatchEvent(new Event('fitsense-locked'));
  }
  return res;
}

export async function getJSON(path) {
  const res = await authFetch(`${API}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export const waLink = (phone, text) => `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;

// JSON helper: returns the data, or throws an Error with a readable message (backend "detail" text).
export async function call(path, { method = 'GET', body, auth = true } = {}) {
  const opts = { method, headers: {} };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try {
    res = await (auth ? authFetch(`${API}${path}`, opts) : fetch(`${API}${path}`, opts));
  } catch (e) {
    throw new Error(OFFLINE_MSG);
  }
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `Error ${res.status}`);
  return d;
}

// Links to the different portals of this same site (they all live on one page, separated by the # part)
export const siteBase = () => window.location.href.split('#')[0];
export const portalLinks = (code) => ({
  member: siteBase(),
  owner: siteBase() + '#/owner',
  visitor: siteBase() + '#/join/' + code,
});
