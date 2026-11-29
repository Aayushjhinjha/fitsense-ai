import React, { useState, useRef, useEffect } from 'react';
import { API } from './api';

const TEXT = {
  en: {
    greeting: (n) => `Hello! 🙏 I'm the AI assistant of ${n}. Would you like to join the gym, or do you have a question?`,
    placeholder: 'Ask anything — in English or Hindi...',
    subtitle: 'Available 24/7 — English + Hindi',
    lead: 'Lead captured! The gym owner has been notified.',
    error: "Sorry, I'm having a connection issue right now. Please try again in a little while.",
    typing: 'Typing...',
    send: 'Send',
    chips: ['What are the membership plans?', 'How much is the monthly fee?', 'What are the gym timings?', 'Is there a free trial?'],
  },
  hi: {
    greeting: (n) => `नमस्ते! 🙏 मैं ${n} का AI असिस्टेंट हूँ। क्या आप जिम जॉइन करना चाहते हैं या कोई सवाल है?`,
    placeholder: 'कुछ भी पूछें — हिंदी या English में...',
    subtitle: '24/7 उपलब्ध — हिंदी + English',
    lead: 'आपकी जानकारी सेव हो गई! जिम ओनर को सूचित कर दिया गया है।',
    error: 'क्षमा करें, अभी कनेक्शन में समस्या है। कृपया थोड़ी देर बाद कोशिश करें।',
    typing: 'लिख रहा है...',
    send: 'भेजें',
    chips: ['मेंबरशिप प्लान क्या हैं?', 'मंथली फीस कितनी है?', 'जिम का समय क्या है?', 'क्या फ्री ट्रायल मिलेगा?'],
  },
};

function SalesAgent({ gym, gymName }) {
  const gname = gymName || 'our gym';
  const [lang, setLang] = useState('en');
  const t = TEXT[lang];
  const [messages, setMessages] = useState([
    { role: 'bot', greeting: true, text: TEXT.en.greeting(gname), time: new Date().toLocaleTimeString() }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [leadCaptured, setLeadCaptured] = useState(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Switching language re-writes the greeting (only while it is still the first message)
  const switchLang = (l) => {
    setLang(l);
    setMessages(prev => prev.map(m => (m.greeting ? { ...m, text: TEXT[l].greeting(gname) } : m)));
  };

  const sendMessage = async () => {
    if (!input.trim() || loading) return;

    const userMsg = { role: 'user', text: input, time: new Date().toLocaleTimeString() };
    setMessages(prev => [...prev, userMsg]);
    const userInput = input;
    setInput('');
    setLoading(true);

    try {
      const res = await fetch(`${API}/sales-agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gym,
          message: userInput,
          lang,
          history: messages.map(m => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: m.text }))
        })
      });
      const data = await res.json();
      const botMsg = { role: 'bot', text: data.reply, time: new Date().toLocaleTimeString() };
      setMessages(prev => [...prev, botMsg]);

      if (data.lead_captured) setLeadCaptured(true);
    } catch (e) {
      setMessages(prev => [...prev, { role: 'bot', text: t.error, time: new Date().toLocaleTimeString() }]);
    }
    setLoading(false);
  };

  return (
    <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div>
          <h2 style={{ color: '#2d6a4f', margin: '0 0 2px', fontSize: '18px' }}>AI Sales Agent</h2>
          <p style={{ color: '#888', margin: 0, fontSize: '12px' }}>{t.subtitle}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {[['en', 'English'], ['hi', 'हिंदी']].map(([code, label]) => (
            <button key={code} onClick={() => switchLang(code)} aria-pressed={lang === code}
              style={{ padding: '4px 10px', borderRadius: '14px', border: '1px solid #2d6a4f', cursor: 'pointer', fontSize: '12px',
                background: lang === code ? '#2d6a4f' : '#fff', color: lang === code ? '#fff' : '#2d6a4f', fontWeight: 'bold' }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {leadCaptured && (
        <div style={{ background: '#d8f3dc', borderRadius: '10px', padding: '10px 14px', marginBottom: '12px', fontSize: '13px', color: '#1b4332', fontWeight: 'bold', textAlign: 'center' }}>
          {t.lead}
        </div>
      )}

      {/* Chat messages */}
      <div style={{ height: '300px', overflowY: 'auto', marginBottom: '12px', padding: '8px', background: '#f8f8f8', borderRadius: '10px' }}>
        {messages.map((msg, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start', marginBottom: '10px' }}>
            <div style={{ maxWidth: '80%' }}>
              <div style={{
                padding: '10px 14px', borderRadius: msg.role === 'user' ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                background: msg.role === 'user' ? '#2d6a4f' : '#fff',
                color: msg.role === 'user' ? '#fff' : '#333',
                fontSize: '13px', lineHeight: '1.5',
                boxShadow: '0 1px 4px rgba(0,0,0,0.08)'
              }}>
                {msg.text}
              </div>
              <div style={{ fontSize: '10px', color: '#aaa', marginTop: '3px', textAlign: msg.role === 'user' ? 'right' : 'left' }}>
                {msg.time}
              </div>
            </div>
          </div>
        ))}
        {loading && (
          <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: '10px' }}>
            <div style={{ padding: '10px 14px', borderRadius: '16px 16px 16px 4px', background: '#fff', fontSize: '13px', color: '#888', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
              {t.typing}
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick replies */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
        {t.chips.map((reply, i) => (
          <button key={i} onClick={() => setInput(reply)}
            style={{ padding: '5px 10px', borderRadius: '20px', border: '1px solid #2d6a4f', background: '#fff', color: '#2d6a4f', fontSize: '11px', cursor: 'pointer' }}>
            {reply}
          </button>
        ))}
      </div>

      {/* Input */}
      <div style={{ display: 'flex', gap: '8px' }}>
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyPress={e => e.key === 'Enter' && sendMessage()}
          placeholder={t.placeholder}
          style={{ flex: 1, padding: '10px 14px', borderRadius: '10px', border: '1.5px solid #ddd', fontSize: '13px', outline: 'none' }}
        />
        <button onClick={sendMessage} disabled={loading}
          style={{ background: '#2d6a4f', color: '#fff', padding: '10px 18px', borderRadius: '10px', border: 'none', fontSize: '14px', cursor: 'pointer', fontWeight: 'bold' }}>
          {t.send}
        </button>
      </div>
    </div>
  );
}

export default SalesAgent;