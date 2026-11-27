import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';

export default function WeddingProviderCalendar() {
  const [date, setDate] = useState('');
  const [slotsText, setSlotsText] = useState('');
  const [msg, setMsg] = useState('');

  const save = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const slots = slotsText.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [s, e] = l.split('-'); return { start: s, end: e }; });
      const res = await fetch('/api/wedding/provider/availability', { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ date, slots }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setMsg('Saved');
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Provider Calendar</h1>
      <input type="date" value={date} onChange={e => setDate(e.target.value)} className="bg-neutral-900 border border-neutral-800 rounded p-2 mb-3" />
      <textarea value={slotsText} onChange={e => setSlotsText(e.target.value)} placeholder="Slots: 09:00-10:00" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2 mb-3" />
      <button onClick={save} className="px-4 py-2 bg-amber-500 text-black rounded font-bold">Save</button>
      {msg && <div className="mt-2 text-sm">{msg}</div>}
    </div>
  );
}
