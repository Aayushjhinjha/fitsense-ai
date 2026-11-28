import React, { useState, useEffect, useCallback, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import jsQR from 'jsqr';
import { API, OFFLINE_MSG, authFetch, getJSON } from './api';

const QR_COOLDOWN_MS = 4000;
const qrValue = (m) => `FITSENSE:${m.id}:${m.qrToken}`;

function QREntry({ user }) {
  const [members, setMembers] = useState([]);
  const [scannedMember, setScannedMember] = useState(null);
  const [attendance, setAttendance] = useState([]);
  const [selectedMember, setSelectedMember] = useState(null);
  const [view, setView] = useState('members');
  const [error, setError] = useState('');
  const [camOn, setCamOn] = useState(false);
  const [scanResult, setScanResult] = useState(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const lastCodeRef = useRef({ code: '', at: 0 });
  const busyRef = useRef(false);
  const clearTimerRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const [m, a] = await Promise.all([getJSON('/members'), getJSON('/attendance')]);
      setMembers(m.map(x => ({ ...x, membership: x.status })));
      setAttendance(a);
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

  const showResult = (r) => {
    setScanResult(r);
    clearTimeout(clearTimerRef.current);
    clearTimerRef.current = setTimeout(() => setScanResult(null), 3500);
  };

  // Manual entry (staff) — when the member has no phone / QR
  const manualEntry = async (member) => {
    try {
      const res = await authFetch(`${API}/members/${member.id}/entry`, { method: 'POST' });
      const d = await res.json();
      showResult({ kind: d.allowed ? 'allowed' : 'expired', name: member.name });
      load();
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  };

  const handleCode = useCallback(async (code) => {
    try {
      const res = await authFetch(`${API}/entry/qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        showResult({ kind: d.allowed ? 'allowed' : 'expired', name: d.member.name });
        load();
      } else if (res.status !== 401) {
        showResult({ kind: 'invalid', name: '', msg: d.detail || 'Invalid QR code' });
      }
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  }, [load]);

  const startCam = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      videoRef.current.srcObject = stream;
      setCamOn(true);
      setError('');
    } catch (e) {
      setError('Could not open the camera. Allow camera permission in your browser.');
    }
  };

  const stopCam = () => {
    const v = videoRef.current;
    if (v && v.srcObject) {
      v.srcObject.getTracks().forEach(t => t.stop());
      v.srcObject = null;
    }
    setCamOn(false);
  };

  // stop the camera when the tab changes / component unmounts
  useEffect(() => () => {
    const v = videoRef.current;
    if (v && v.srcObject) v.srcObject.getTracks().forEach(t => t.stop());
    clearTimeout(clearTimerRef.current);
  }, []);

  // QR scan loop
  useEffect(() => {
    if (!camOn || view !== 'scan') return undefined;
    const timer = setInterval(async () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (busyRef.current || !video || !canvas || video.readyState < 2 || !video.videoWidth) return;
      const w = Math.min(video.videoWidth, 640);
      const h = Math.round((video.videoHeight / video.videoWidth) * w);
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);
      const found = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
      if (!found || !found.data) return;
      const now = Date.now();
      if (found.data === lastCodeRef.current.code && now - lastCodeRef.current.at < QR_COOLDOWN_MS) return;
      lastCodeRef.current = { code: found.data, at: now };
      busyRef.current = true;
      await handleCode(found.data);
      busyRef.current = false;
    }, 300);
    return () => clearInterval(timer);
  }, [camOn, view, handleCode]);

  return (
    <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '20px' }}>
      <h2 style={{ color: '#2d6a4f', margin: '0 0 4px', fontSize: '18px' }}>QR Entry System</h2>
      <p style={{ color: '#888', marginBottom: '16px', fontSize: '13px' }}>Member QR codes aur attendance tracking</p>
      {error && <div style={{ background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>{error}</div>}

      {/* Tab buttons */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
        {['members', 'scan', 'attendance'].map(tab => (
          <button key={tab} onClick={() => setView(tab)}
            style={{ padding: '8px 16px', borderRadius: '20px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: view === tab ? 'bold' : 'normal', background: view === tab ? '#2d6a4f' : '#f0f4f0', color: view === tab ? '#fff' : '#555' }}>
            {tab === 'members' ? 'Members' : tab === 'scan' ? 'Scan Entry' : 'Attendance'}
          </button>
        ))}
      </div>

      {/* Members View */}
      {view === 'members' && (
        <div>
          <p style={{ fontSize: '13px', color: '#888', marginBottom: '12px' }}>Each member's QR code — for gym entry</p>
          {members.length === 0 && <div style={{ textAlign: 'center', padding: '20px', color: '#aaa', fontSize: '13px' }}>No members yet. Add a member in the Owner Dashboard.</div>}
          {members.map(member => (
            <div key={member.id} onClick={() => setSelectedMember(selectedMember?.id === member.id ? null : member)}
              style={{ background: '#f8f8f8', borderRadius: '10px', padding: '14px', marginBottom: '10px', cursor: 'pointer', border: `2px solid ${selectedMember?.id === member.id ? '#2d6a4f' : '#eee'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '14px' }}>{member.name}</div>
                  <div style={{ fontSize: '12px', color: '#888' }}>ID: {member.code} • Expiry: {member.expiry}</div>
                </div>
                <span style={{ padding: '4px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', background: member.membership === 'active' ? '#d8f3dc' : '#ffe0e0', color: member.membership === 'active' ? '#1b4332' : '#c00' }}>
                  {member.membership === 'active' ? 'Active' : 'Expired'}
                </span>
              </div>

              {selectedMember?.id === member.id && (
                <div style={{ marginTop: '14px', textAlign: 'center' }}>
                  <QRCodeSVG value={qrValue(member)} size={140} fgColor="#1b4332" />
                  <div style={{ fontSize: '12px', color: '#888', marginTop: '6px' }}>Scan this QR for gym entry</div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Scan View */}
      {view === 'scan' && (
        <div>
          <video ref={videoRef} autoPlay playsInline muted
            style={{ width: '100%', borderRadius: '10px', border: '2px solid #b7e4c7', display: camOn ? 'block' : 'none', marginBottom: '10px' }} />
          <canvas ref={canvasRef} style={{ display: 'none' }} />
          {!camOn && (
            <div style={{ background: '#f0f4f0', borderRadius: '10px', padding: '30px', textAlign: 'center', color: '#aaa', marginBottom: '10px', fontSize: '13px' }}>
              Camera is off — press Start to scan a member's QR
            </div>
          )}
          {!camOn ? (
            <button onClick={startCam} style={{ width: '100%', background: '#2d6a4f', color: '#fff', padding: '12px', borderRadius: '8px', border: 'none', fontSize: '14px', cursor: 'pointer', marginBottom: '14px' }}>
              Start QR Scanner
            </button>
          ) : (
            <button onClick={stopCam} style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', color: '#555', fontSize: '14px', cursor: 'pointer', marginBottom: '14px' }}>
              Scanner Stop
            </button>
          )}

          {camOn && !scanResult && (
            <div style={{ padding: '12px', borderRadius: '12px', background: '#f0f4f0', textAlign: 'center', marginBottom: '14px', fontSize: '13px', color: '#555' }}>
              Show the member's QR to the camera...
            </div>
          )}

          {scanResult && scanResult.kind === 'invalid' && (
            <div style={{ padding: '16px', borderRadius: '12px', marginBottom: '14px', background: '#fff3cd', border: '2px solid #f4a261', textAlign: 'center' }}>
              <div style={{ fontSize: '24px' }}>?</div>
              <div style={{ fontWeight: 'bold', fontSize: '15px', color: '#856404' }}>Invalid QR</div>
              <div style={{ fontSize: '12px', color: '#888', marginTop: '4px' }}>{scanResult.msg}</div>
            </div>
          )}

          {scanResult && scanResult.kind !== 'invalid' && (
            <div style={{ padding: '16px', borderRadius: '12px', marginBottom: '14px', background: scanResult.kind === 'allowed' ? '#d8f3dc' : '#ffe0e0', border: `2px solid ${scanResult.kind === 'allowed' ? '#2d6a4f' : '#c00'}`, textAlign: 'center' }}>
              <div style={{ fontSize: '24px' }}>{scanResult.kind === 'allowed' ? '✓' : '✗'}</div>
              <div style={{ fontWeight: 'bold', fontSize: '16px', color: scanResult.kind === 'allowed' ? '#1b4332' : '#c00' }}>
                {scanResult.kind === 'allowed' ? `Welcome, ${scanResult.name}!` : `Entry Denied — ${scanResult.name}`}
              </div>
              <div style={{ fontSize: '12px', color: '#888', marginTop: '4px' }}>
                {scanResult.kind === 'allowed' ? 'Attendance marked' : 'Membership expired — please renew'}
              </div>
            </div>
          )}

          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#2d6a4f', margin: '6px 0 8px' }}>Manual Entry (staff)</div>
          <p style={{ fontSize: '12px', color: '#888', margin: '0 0 8px' }}>Use this when the member does not have their phone / QR</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {members.length === 0 && <div style={{ textAlign: 'center', color: '#aaa', fontSize: '13px', padding: '10px' }}>No members</div>}
            {members.map(member => (
              <button key={member.id} onClick={() => manualEntry(member)}
                style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #ddd', background: '#f8f8f8', cursor: 'pointer', textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '14px' }}>{member.name}</div>
                  <div style={{ fontSize: '12px', color: '#888' }}>{member.code} • {member.membership === 'active' ? 'Active' : 'Expired'}</div>
                </div>
                <span style={{ fontSize: '12px', color: '#2d6a4f', fontWeight: 'bold' }}>Entry</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Attendance View */}
      {view === 'attendance' && (
        <div>
          <p style={{ fontSize: '13px', color: '#888', marginBottom: '12px' }}>Today's attendance — {attendance.length} entries</p>
          {attendance.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '30px', color: '#aaa', fontSize: '13px' }}>
              No entries yet — scan in the Scan Entry tab
            </div>
          ) : (
            attendance.map((entry, i) => (
              <div key={i} style={{ background: '#f8f8f8', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '13px' }}>{entry.name}</div>
                  <div style={{ fontSize: '12px', color: '#888' }}>{entry.ts.slice(0, 10)} • {entry.ts.slice(11, 19)}</div>
                </div>
                <span style={{ padding: '4px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', background: '#d8f3dc', color: '#1b4332' }}>
                  Entry Allowed
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default QREntry;