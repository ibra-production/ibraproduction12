import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';

export default function WeddingProviderBookings() {
  const [items, setItems] = useState<any[]>([]);
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/provider/bookings', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setItems(data.items || []);
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  useEffect(() => { load(); }, []);

  const act = async (id: string, action: 'accept' | 'reject') => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const res = await fetch(`/api/wedding/provider/bookings/${id}/${action}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'rejected' }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      await load();
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  const cancel = async (id: string) => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const res = await fetch(`/api/wedding/provider/bookings/${id}/cancel`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'provider cancelled' }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      await load();
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Provider Bookings</h1>
      {msg && <div className="text-red-400 mb-3">{msg}</div>}
      {items.length === 0 && <div className="text-neutral-500">No bookings.</div>}
      {items.map(b => (
        <div key={b.id} className="wedding-card mb-3">
          <div>{b.date} {b.start}-{b.end}</div>
          <div className="text-sm text-neutral-400">Status: {b.status}</div>
          {b.status === 'pending' && (
            <div className="mt-2 flex gap-2">
              <button onClick={() => act(b.id, 'accept')} className="px-3 py-1 bg-green-600 text-white rounded">Accept</button>
              <button onClick={() => act(b.id, 'reject')} className="px-3 py-1 bg-red-600 text-white rounded">Reject</button>
            </div>
          )}
          {['pending','accepted'].includes(b.status) && (
            <button onClick={() => cancel(b.id)} className="mt-2 px-3 py-1 bg-neutral-700 text-white rounded">Cancel</button>
          )}
        </div>
      ))}
    </div>
  );
}
