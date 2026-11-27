import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';

export default function WeddingCustomerBooking() {
  const [providerId, setProviderId] = useState('');
  const [date, setDate] = useState('');
  const [slots, setSlots] = useState<any[]>([]);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [msg, setMsg] = useState('');
  const [holdId, setHoldId] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!providerId || !date) return;
    fetch(`/api/wedding/provider/${providerId}/availability?date=${date}`).then(r => r.json()).then(d => setSlots(d.availability?.slots || [])).catch(() => setSlots([]));
  }, [providerId, date]);

  const createHold = async () => {
    setBusy(true); setMsg('');
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Login required');
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/holds', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ providerId, date, start, end }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setHoldId(data.holdId);
      setExpiresAt(data.expiresAt);
      setMsg('Hold created');
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
    finally { setBusy(false); }
  };

  const confirmHold = async () => {
    if (!holdId) return;
    setBusy(true); setMsg('');
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Login required');
      const token = await user.getIdToken();
      const res = await fetch(`/api/wedding/holds/${holdId}/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setMsg('Booking confirmed');
      setHoldId(''); setExpiresAt('');
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
    finally { setBusy(false); }
  };

  const releaseHold = async () => {
    if (!holdId) return;
    setBusy(true); setMsg('');
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Login required');
      const token = await user.getIdToken();
      const res = await fetch(`/api/wedding/holds/${holdId}/release`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setMsg('Hold released');
      setHoldId(''); setExpiresAt('');
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
    finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Book Provider</h1>
      <input value={providerId} onChange={e => setProviderId(e.target.value)} placeholder="Provider ID" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2 mb-3" />
      <input type="date" value={date} onChange={e => setDate(e.target.value)} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2 mb-3" />
      <div className="mb-3 text-sm">{slots.map((s, i) => <div key={i}>{s.start}-{s.end}</div>)}</div>
      <input value={start} onChange={e => setStart(e.target.value)} placeholder="Start HH:MM" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2 mb-3" />
      <input value={end} onChange={e => setEnd(e.target.value)} placeholder="End HH:MM" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2 mb-3" />
      <div className="flex gap-2">
        <button disabled={busy} onClick={createHold} className="px-4 py-2 bg-amber-500 text-black rounded font-bold">Create Hold</button>
        {holdId && <button disabled={busy} onClick={confirmHold} className="px-4 py-2 bg-green-600 text-white rounded font-bold">Confirm</button>}
        {holdId && <button disabled={busy} onClick={releaseHold} className="px-4 py-2 bg-red-600 text-white rounded font-bold">Release</button>}
      </div>
      {expiresAt && <div className="mt-2 text-sm">Expires: {expiresAt}</div>}
      {msg && <div className="mt-2 text-sm">{msg}</div>}
    </div>
  );
}
