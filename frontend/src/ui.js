import React from 'react';

export const C = { dark: '#1b4332', main: '#2d6a4f', light: '#b7e4c7', soft: '#d8f3dc', bg: '#f0f4f0' };

export const card = { background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '16px' };
export const input = { width: '100%', padding: '11px 13px', borderRadius: '10px', border: '1.5px solid #ddd', fontSize: '14px', outline: 'none', boxSizing: 'border-box' };
export const btn = (bg = C.main, fg = '#fff') => ({ background: bg, color: fg, padding: '10px 16px', borderRadius: '8px', border: 'none', fontSize: '13px', cursor: 'pointer', fontWeight: 'bold' });
export const ghost = { background: 'transparent', border: '1px solid #ccc', color: '#777', padding: '6px 12px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px' };
export const errBox = { background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '13px', marginBottom: '12px' };
export const okBox = { background: C.soft, color: C.dark, borderRadius: '10px', padding: '10px 14px', fontSize: '13px', marginBottom: '12px' };

export function Field({ label, hint, children }) {
  return (
    <label style={{ display: 'block', marginBottom: '12px', textAlign: 'left' }}>
      <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#555', marginBottom: '4px' }}>{label}</div>
      {children}
      {hint && <div style={{ fontSize: '11px', color: '#999', marginTop: '3px' }}>{hint}</div>}
    </label>
  );
}

export function Badge({ children, bg = C.soft, fg = C.dark }) {
  return <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '10px', fontWeight: 'bold', background: bg, color: fg }}>{children}</span>;
}

// Page shell: green header + optional tab bar + content column
export function Shell({ title, subtitle, right, tabs, tab, onTab, children }) {
  return (
    <div style={{ fontFamily: 'Arial', background: C.bg, minHeight: '100vh', paddingBottom: '40px' }}>
      <div style={{ background: C.main, padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
        <div>
          <div style={{ color: '#fff', fontSize: '20px', fontWeight: 'bold' }}>{title}</div>
          {subtitle && <div style={{ color: C.light, fontSize: '13px' }}>{subtitle}</div>}
        </div>
        {right}
      </div>
      {tabs && (
        <div style={{ background: C.dark, position: 'sticky', top: 0, zIndex: 10, overflowX: 'auto' }}>
          <div style={{ display: 'flex', maxWidth: '640px', margin: '0 auto' }}>
            {tabs.map(t => (
              <button key={t.id} onClick={() => onTab(t.id)}
                style={{ flex: 1, minWidth: '70px', padding: '10px 6px', border: 'none', cursor: 'pointer', background: tab === t.id ? C.main : 'transparent', color: tab === t.id ? '#fff' : C.light, fontSize: '12px', fontWeight: tab === t.id ? 'bold' : 'normal', borderBottom: tab === t.id ? '3px solid #95d5b2' : '3px solid transparent' }}>
                <div style={{ fontSize: '16px' }}>{t.icon}</div>
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div style={{ maxWidth: '640px', margin: '0 auto', padding: '20px 16px' }}>{children}</div>
    </div>
  );
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { window.prompt('Copy this:', text); return false; }
}
