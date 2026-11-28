import React, { useRef, useState, useEffect } from 'react';
import { API, authFetch } from './api';

function FormChecker() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [showCamera, setShowCamera] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [angle, setAngle] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => {
    // stop the camera when the tab changes
    const v = videoRef.current;
    if (v && v.srcObject) v.srcObject.getTracks().forEach(t => t.stop());
  }, []);

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      videoRef.current.srcObject = stream;
      setShowCamera(true);
      setError('');
    } catch (e) {
      setError('Could not open the camera. Allow camera permission in your browser.');
    }
  };

  const stopCamera = () => {
    const v = videoRef.current;
    if (v && v.srcObject) {
      v.srcObject.getTracks().forEach(t => t.stop());
      v.srcObject = null;
    }
    setShowCamera(false);
  };

  const analyzePose = () => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;
    setLoading(true);
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob(async (blob) => {
      try {
        const formData = new FormData();
        formData.append('file', blob, 'pose.jpg');
        const res = await authFetch(`${API}/analyze-pose`, { method: 'POST', body: formData });
        const data = await res.json();
        setFeedback(data.feedback);
        setAngle(data.detected ? data.knee_angle : null);
        setError('');
      } catch (e) {
        setError('Cannot connect to the backend. Is the backend running?');
      }
      setLoading(false);
    }, 'image/jpeg');
  };

  return (
    <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '20px' }}>
      <h2 style={{ color: '#2d6a4f', margin: '0 0 4px', fontSize: '18px' }}>AI Form Checker</h2>
      <p style={{ color: '#888', marginBottom: '14px', fontSize: '13px' }}>Check your squat form in real time</p>

      {error && <div style={{ background: '#ffe0e0', color: '#c00', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', marginBottom: '12px' }}>{error}</div>}

      <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', borderRadius: '10px', border: '2px solid #b7e4c7', display: showCamera ? 'block' : 'none' }} />
      <canvas ref={canvasRef} style={{ display: 'none' }} />
      {showCamera && <div style={{ height: '12px' }} />}

      {!showCamera ? (
        <button onClick={startCamera} style={{ background: '#2d6a4f', color: '#fff', padding: '12px 28px', borderRadius: '8px', border: 'none', fontSize: '15px', cursor: 'pointer', width: '100%' }}>
          Turn Camera On
        </button>
      ) : (
        <div style={{ display: 'flex', gap: '8px' }}>
          <button onClick={analyzePose} disabled={loading} style={{ flex: 1, background: '#1b4332', color: '#fff', padding: '12px 28px', borderRadius: '8px', border: 'none', fontSize: '15px', cursor: 'pointer' }}>
            {loading ? 'Analyzing...' : 'Analyze Squat'}
          </button>
          <button onClick={stopCamera} style={{ padding: '12px 18px', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', color: '#555', cursor: 'pointer', fontSize: '14px' }}>
            Stop
          </button>
        </div>
      )}

      {feedback && (
        <div style={{ marginTop: '16px', padding: '16px', borderRadius: '12px', background: feedback.includes('Perfect') ? '#d8f3dc' : '#fff3cd', border: `2px solid ${feedback.includes('Perfect') ? '#2d6a4f' : '#ffc107'}` }}>
          <div style={{ fontSize: '17px', fontWeight: 'bold', color: '#1b4332' }}>{feedback}</div>
          {angle && <div style={{ color: '#555', marginTop: '4px', fontSize: '14px' }}>Knee Angle: {angle}°</div>}
        </div>
      )}
    </div>
  );
}

export default FormChecker;
