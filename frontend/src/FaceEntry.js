import React, { useRef, useState, useEffect, useCallback } from 'react';
import * as faceapi from 'face-api.js';
import { API, OFFLINE_MSG, authFetch, getJSON } from './api';

// Smaller distance = same person. A smaller number is stricter (a wrong person will not get in).
const MATCH_THRESHOLD = 0.5;
const SCAN_EVERY_MS = 1000;
const SAME_PERSON_COOLDOWN_MS = 8000;

const box = { background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '20px' };

function FaceEntry({ user }) {
  const videoRef = useRef(null);
  const busyRef = useRef(false);
  const matcherRef = useRef(null);
  const membersRef = useRef([]);
  const lastSeenRef = useRef({});

  const [tab, setTab] = useState('scan');
  const [cameraOn, setCameraOn] = useState(false);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [members, setMembers] = useState([]);
  const [enrolledCount, setEnrolledCount] = useState(0);
  const [result, setResult] = useState(null);
  const [attendance, setAttendance] = useState([]);
  const [error, setError] = useState('');
  const [regMemberId, setRegMemberId] = useState('');
  const [regMsg, setRegMsg] = useState('');
  const [consent, setConsent] = useState(false);
  const [regBusy, setRegBusy] = useState(false);

  const loadMembers = useCallback(async () => {
    try {
      const m = await getJSON('/members');
      setMembers(m);
      membersRef.current = m;
      setError('');
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  }, []);

  // Load registered faces from the backend and build the matcher
  const loadFaces = useCallback(async () => {
    try {
      const faces = await getJSON('/faces');
      const labeled = faces
        .filter(f => f.descriptors.length > 0)
        .map(f => new faceapi.LabeledFaceDescriptors(String(f.id), f.descriptors.map(d => new Float32Array(d))));
      matcherRef.current = labeled.length ? new faceapi.FaceMatcher(labeled, MATCH_THRESHOLD) : null;
      setEnrolledCount(labeled.length);
    } catch (e) {
      setError(OFFLINE_MSG);
    }
  }, []);

  useEffect(() => {
    loadMembers();
    loadFaces();
    const t = setInterval(loadMembers, 10000);
    return () => clearInterval(t);
  }, [loadMembers, loadFaces]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
          faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
          faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
        ]);
        setModelsLoaded(true);
      } catch (e) {
        console.log('Models load error:', e);
      }
      setLoading(false);
    })();
  }, []);

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      videoRef.current.srcObject = stream;
      setCameraOn(true);
    } catch (e) {
      setError('Could not open the camera. Allow camera permission in your browser.');
    }
  };

  const stopCamera = () => {
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject.getTracks().forEach(t => t.stop());
      videoRef.current.srcObject = null;
    }
    setCameraOn(false);
    setResult(null);
  };

  useEffect(() => () => {
    // stop the camera when leaving the page
    if (videoRef.current?.srcObject) videoRef.current.srcObject.getTracks().forEach(t => t.stop());
  }, []);

  const detect = () =>
    faceapi
      .detectSingleFace(videoRef.current, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptor();

  // ---------- Auto scan loop ----------
  useEffect(() => {
    if (!(cameraOn && modelsLoaded && tab === 'scan')) return undefined;

    const timer = setInterval(async () => {
      const video = videoRef.current;
      if (busyRef.current || !video || video.readyState < 2) return;
      busyRef.current = true;
      try {
        const det = await detect();
        if (!det) {
          setResult(prev => (prev && prev.kind === 'unknown' ? null : prev));
          return;
        }
        if (!matcherRef.current) {
          setResult({ kind: 'noface' });
          return;
        }
        const best = matcherRef.current.findBestMatch(det.descriptor);
        if (best.label === 'unknown') {
          setResult({ kind: 'unknown' });
          return;
        }
        const member = membersRef.current.find(m => String(m.id) === best.label);
        if (!member) return;

        const now = Date.now();
        const last = lastSeenRef.current[member.id] || 0;
        if (now - last < SAME_PERSON_COOLDOWN_MS) return; // avoid repeated entries for the same person
        lastSeenRef.current[member.id] = now;

        const res = await authFetch(`${API}/members/${member.id}/entry`, { method: 'POST' });
        const d = await res.json();
        const entry = {
          kind: d.allowed ? 'allowed' : 'expired',
          name: member.name,
          confidence: Math.round((1 - best.distance) * 100),
          time: new Date().toLocaleTimeString(),
        };
        setResult(entry);
        if (d.allowed) setAttendance(prev => [entry, ...prev]);
      } catch (e) {
        console.log('scan error', e);
      } finally {
        busyRef.current = false;
      }
    }, SCAN_EVERY_MS);

    return () => clearInterval(timer);
  }, [cameraOn, modelsLoaded, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Register face ----------
  const registerFace = async () => {
    if (!regMemberId) { setRegMsg('Please choose a member first'); return; }
    if (!consent) { setRegMsg('Please confirm the member has agreed to face registration.'); return; }
    setRegBusy(true);
    setRegMsg('');
    try {
      const det = await detect();
      if (!det) {
        setRegMsg('No face detected. Look straight at the camera in good light.');
      } else {
        const res = await authFetch(`${API}/members/${regMemberId}/face`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ descriptor: Array.from(det.descriptor), consent: true }),
        });
        const d = await res.json();
        if (!res.ok) {
          setRegMsg(d.detail || 'Registration failed');
        } else {
          setRegMsg(`Face saved (${d.faceCount} photo). Register 3 times from different angles for better accuracy.`);
          await loadMembers();
          await loadFaces();
        }
      }
    } catch (e) {
      setRegMsg(OFFLINE_MSG);
    }
    setRegBusy(false);
  };

  const clearFace = async () => {
    if (!regMemberId) return;
    if (!window.confirm("Remove this member's registered face?")) return;
    try {
      await authFetch(`${API}/members/${regMemberId}/face`, { method: 'DELETE' });
      setRegMsg('Face removed.');
      await loadMembers();
      await loadFaces();
    } catch (e) {
      setRegMsg(OFFLINE_MSG);
    }
  };

  const regMember = members.find(m => String(m.id) === String(regMemberId));
  const tabBtn = (t, label) => (
    <button onClick={() => setTab(t)}
      style={{ padding: '7px 14px', borderRadius: '20px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: tab === t ? 'bold' : 'normal', background: tab === t ? '#2d6a4f' : '#f0f4f0', color: tab === t ? '#fff' : '#555' }}>
      {label}
    </button>
  );

  return (
    <div style={box}>
      <h2 style={{ color: '#2d6a4f', margin: '0 0 4px', fontSize: '18px' }}>Face Recognition Entry</h2>
      <p style={{ color: '#888', marginBottom: '12px', fontSize: '13px' }}>Scan a face with the camera — automatic entry</p>

      {error && <div style={{ background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>{error}</div>}

      <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
        <span style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', background: modelsLoaded ? '#d8f3dc' : '#fff3cd', color: modelsLoaded ? '#1b4332' : '#856404' }}>
          {loading ? 'AI Models Loading...' : modelsLoaded ? 'AI Ready' : 'Models Not Loaded'}
        </span>
        <span style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', background: cameraOn ? '#d8f3dc' : '#f0f4f0', color: cameraOn ? '#1b4332' : '#555' }}>
          {cameraOn ? 'Camera On' : 'Camera Off'}
        </span>
        <span style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', background: '#e8f4ff', color: '#185FA5' }}>
          {enrolledCount} members registered
        </span>
      </div>

      {!loading && !modelsLoaded && (
        <div style={{ background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>
          Face models not found. The <b>frontend/public/models</b> folder must contain 7 model files (see the setup steps).
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
        {tabBtn('scan', 'Scan Entry')}
        {tabBtn('register', 'Register Face')}
      </div>

      {/* Camera */}
      <div style={{ marginBottom: '14px' }}>
        <video ref={videoRef} autoPlay playsInline muted
          style={{ width: '100%', borderRadius: '10px', border: '2px solid #b7e4c7', display: cameraOn ? 'block' : 'none' }} />
        {!cameraOn && (
          <div style={{ background: '#f0f4f0', borderRadius: '10px', padding: '40px', textAlign: 'center', color: '#aaa' }}>
            Camera is off — press Start
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
        {!cameraOn ? (
          <button onClick={startCamera} style={{ flex: 1, background: '#2d6a4f', color: '#fff', padding: '12px', borderRadius: '8px', border: 'none', fontSize: '14px', cursor: 'pointer' }}>
            Start Camera
          </button>
        ) : (
          <button onClick={stopCamera} style={{ flex: 1, padding: '12px', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', color: '#555', cursor: 'pointer', fontSize: '14px' }}>
            Camera Stop
          </button>
        )}
      </div>

      {/* ---------- Scan tab ---------- */}
      {tab === 'scan' && (
        <div>
          {cameraOn && modelsLoaded && !result && (
            <div style={{ padding: '14px', borderRadius: '12px', background: '#f0f4f0', textAlign: 'center', marginBottom: '16px', fontSize: '14px', color: '#555' }}>
              {enrolledCount === 0 ? 'No face registered — register one in the "Register Face" tab first' : 'Step in front of the camera — your face will be scanned automatically...'}
            </div>
          )}

          {result && result.kind === 'noface' && (
            <div style={{ padding: '14px', borderRadius: '12px', background: '#fff3cd', textAlign: 'center', marginBottom: '16px', fontSize: '14px', color: '#856404' }}>
              No face registered yet. First register a member's face in the "Register Face" tab.
            </div>
          )}

          {result && result.kind === 'unknown' && (
            <div style={{ padding: '16px', borderRadius: '12px', marginBottom: '16px', background: '#fff3cd', border: '2px solid #f4a261', textAlign: 'center' }}>
              <div style={{ fontSize: '28px' }}>?</div>
              <div style={{ fontWeight: 'bold', fontSize: '16px', color: '#856404' }}>Face not recognised</div>
              <div style={{ fontSize: '12px', color: '#888', marginTop: '4px' }}>Alert staff — if this is a member, use QR entry or register their face</div>
            </div>
          )}

          {result && (result.kind === 'allowed' || result.kind === 'expired') && (
            <div style={{ padding: '16px', borderRadius: '12px', marginBottom: '16px', background: result.kind === 'allowed' ? '#d8f3dc' : '#ffe0e0', border: `2px solid ${result.kind === 'allowed' ? '#2d6a4f' : '#c00'}`, textAlign: 'center' }}>
              <div style={{ fontSize: '28px' }}>{result.kind === 'allowed' ? '✓' : '✗'}</div>
              <div style={{ fontWeight: 'bold', fontSize: '16px', color: result.kind === 'allowed' ? '#1b4332' : '#c00', marginTop: '4px' }}>
                {result.kind === 'allowed' ? `Welcome, ${result.name}!` : `Entry Denied — ${result.name}`}
              </div>
              <div style={{ fontSize: '12px', color: '#888', marginTop: '4px' }}>
                {result.kind === 'allowed' ? `Attendance marked automatically • match ${result.confidence}%` : 'Membership expired — please renew'}
              </div>
            </div>
          )}

          {attendance.length > 0 && (
            <div>
              <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#2d6a4f', marginBottom: '8px' }}>
                Face Scan Attendance — {attendance.length} entries
              </div>
              {attendance.map((entry, i) => (
                <div key={i} style={{ background: '#f8f8f8', borderRadius: '10px', padding: '10px 14px', marginBottom: '6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '13px' }}>{entry.name}</div>
                    <div style={{ fontSize: '12px', color: '#888' }}>{entry.time}</div>
                  </div>
                  <span style={{ padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', background: '#d8f3dc', color: '#1b4332' }}>
                    Entry Allowed
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---------- Register tab ---------- */}
      {tab === 'register' && (
        <div>
          {members.length === 0 ? (
            <div style={{ textAlign: 'center', color: '#aaa', padding: '16px', fontSize: '13px' }}>Add a member in the Owner Dashboard first.</div>
          ) : (
            <div style={{ display: 'grid', gap: '10px' }}>
              <select value={regMemberId} onChange={e => { setRegMemberId(e.target.value); setRegMsg(''); }}
                style={{ padding: '10px 14px', borderRadius: '10px', border: '1.5px solid #ddd', fontSize: '13px' }}>
                <option value="">Choose a member...</option>
                {members.map(m => (
                  <option key={m.id} value={m.id}>{m.name} ({m.code}) — {m.faceCount ? `${m.faceCount} photo registered` : 'no face registered'}</option>
                ))}
              </select>

              <label style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', fontSize: '12px', color: '#555', lineHeight: 1.4 }}>
                <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} style={{ marginTop: '2px' }} />
                <span>The member has agreed to register their face for gym entry. Only a number code of the face is stored, never a photo, and they can ask to remove it at any time.</span>
              </label>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button onClick={registerFace} disabled={!cameraOn || !modelsLoaded || regBusy || !regMemberId}
                  style={{ flex: 1, background: (!cameraOn || !modelsLoaded || !regMemberId) ? '#9bbcab' : '#185FA5', color: '#fff', padding: '12px', borderRadius: '8px', border: 'none', fontSize: '14px', cursor: 'pointer' }}>
                  {regBusy ? 'Scanning...' : 'Register Face'}
                </button>
                {regMember && regMember.faceCount > 0 && (
                  <button onClick={clearFace} style={{ padding: '12px 16px', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', color: '#c00', cursor: 'pointer', fontSize: '13px' }}>
                    Remove
                  </button>
                )}
              </div>
              {!cameraOn && <div style={{ fontSize: '12px', color: '#856404' }}>Press "Start Camera" first.</div>}
              {regMsg && <div style={{ fontSize: '13px', color: '#1b4332', background: '#f0f4f0', borderRadius: '10px', padding: '10px 14px' }}>{regMsg}</div>}
              <div style={{ fontSize: '11px', color: '#888' }}>
                Register a face only with the member's consent. No photo is saved — only a numeric face code (128 numbers).
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default FaceEntry;
