import React, { useState, useEffect, useCallback } from 'react';
import { call } from './api';
import Onboarding from './Onboarding';

// Member's fitness profile + AI workout and diet plan. The profile is kept on this device only.
function PlansTab({ storageKey }) {
  const read = () => { try { const s = localStorage.getItem(storageKey); return s ? JSON.parse(s) : null; } catch (e) { return null; } };
  const [user, setUser] = useState(read);
  const [workoutPlan, setWorkoutPlan] = useState(null);
  const [dietPlan, setDietPlan] = useState(null);
  const [loading, setLoading] = useState(false);

  const fetchPlans = useCallback(async (u) => {
    setLoading(true);
    try {
      const [workout, diet] = await Promise.all([
        call('/workout-plan', { method: 'POST', body: u }),
        call('/diet-plan', { method: 'POST', body: u }),
      ]);
      setWorkoutPlan(workout);
      setDietPlan(diet);
    } catch (e) {
      console.error(e);
      setWorkoutPlan(null); setDietPlan(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => { if (user) fetchPlans(user); }, [user, fetchPlans]);

  if (!user) {
    return <Onboarding onComplete={(data) => { try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch (e) { /* ignore */ } setUser(data); }} />;
  }

  const pill = (bg, fg, bold) => ({ background: bg, color: fg, padding: '4px 12px', borderRadius: '20px', fontSize: '13px', fontWeight: bold ? 'bold' : 'normal' });
  const box = { background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '20px' };

  return (
    <div>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '20px', flexWrap: 'wrap' }}>
        {[{ label: 'Goal', value: user.goal }, { label: 'Weight', value: user.weight + ' kg' }, { label: 'Height', value: user.height + ' cm' }, { label: 'Diet', value: user.diet }].map(({ label, value }) => (
          <div key={label} style={{ background: '#fff', padding: '12px 16px', borderRadius: '10px', boxShadow: '0 2px 8px rgba(0,0,0,0.07)', flex: '1', textAlign: 'center', minWidth: '80px' }}>
            <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#2d6a4f' }}>{value}</div>
            <div style={{ fontSize: '11px', color: '#888' }}>{label}</div>
          </div>
        ))}
      </div>

      <div style={box}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <h2 style={{ color: '#2d6a4f', margin: 0, fontSize: '18px' }}>Today's Workout</h2>
          <button onClick={() => fetchPlans(user)} style={{ background: '#f0f4f0', border: 'none', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', fontSize: '12px', color: '#2d6a4f' }}>Refresh</button>
        </div>
        {loading ? <div style={{ textAlign: 'center', padding: '20px', color: '#888' }}>Generating your AI workout plan...</div>
          : workoutPlan ? (
            <div>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
                <span style={pill('#d8f3dc', '#1b4332', true)}>{workoutPlan.day}</span>
                <span style={pill('#f0f4f0', '#555')}>{workoutPlan.duration}</span>
                <span style={pill('#fff3cd', '#856404')}>{workoutPlan.calories}</span>
              </div>
              {workoutPlan.exercises && workoutPlan.exercises.map((ex, i) => (
                <div key={i} style={{ background: '#f8f8f8', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px', borderLeft: '3px solid #2d6a4f' }}>
                  <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '14px' }}>{ex.name}</div>
                  <div style={{ color: '#555', fontSize: '13px', marginTop: '2px' }}>{ex.sets} sets × {ex.reps} reps • Rest: {ex.rest}</div>
                  <div style={{ color: '#888', fontSize: '12px', marginTop: '2px', fontStyle: 'italic' }}>Tip: {ex.tip}</div>
                </div>
              ))}
            </div>
          ) : <div style={{ textAlign: 'center', color: '#aaa' }}>Could not load the plan — please refresh</div>}
      </div>

      <div style={box}>
        <h2 style={{ color: '#2d6a4f', margin: '0 0 14px', fontSize: '18px' }}>Today's Indian Diet Plan</h2>
        {loading ? <div style={{ textAlign: 'center', padding: '20px', color: '#888' }}>Generating your AI diet plan...</div>
          : dietPlan ? (
            <div>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
                <span style={pill('#fff3cd', '#856404', true)}>{dietPlan.calories}</span>
                <span style={pill('#d8f3dc', '#1b4332')}>Protein: {dietPlan.protein}</span>
              </div>
              {dietPlan.meals && dietPlan.meals.map((meal, i) => (
                <div key={i} style={{ background: '#f8f8f8', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px', borderLeft: '3px solid #f4a261' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <div style={{ fontWeight: 'bold', color: '#1b4332', fontSize: '14px' }}>{meal.meal}</div>
                    <div style={{ color: '#888', fontSize: '12px' }}>{meal.time}</div>
                  </div>
                  <div style={{ color: '#555', fontSize: '13px', marginTop: '4px' }}>{meal.food}</div>
                  <div style={{ color: '#f4a261', fontSize: '12px', marginTop: '2px', fontWeight: 'bold' }}>{meal.calories}</div>
                </div>
              ))}
            </div>
          ) : <div style={{ textAlign: 'center', color: '#aaa' }}>Could not load the plan — please refresh</div>}
      </div>

      <button onClick={() => { try { localStorage.removeItem(storageKey); } catch (e) { /* ignore */ } setUser(null); }}
        style={{ background: 'transparent', border: '1px solid #ccc', color: '#aaa', padding: '8px 20px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', width: '100%' }}>
        Edit fitness profile
      </button>
    </div>
  );
}

export default PlansTab;
