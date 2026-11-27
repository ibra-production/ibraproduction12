import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';

export default function WeddingNotifications() {
  const [items, setItems] = useState<any[]>([]);
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/notifications', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (res.ok) setItems(data.items || []);
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  useEffect(() => { load(); }, []);

  const markRead = async (id: string) => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      await fetch(`/api/wedding/notifications/${id}/read`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      await load();
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  const markAll = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      await fetch('/api/wedding/notifications/read-all', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      await load();
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  const unread = items.filter(i => !i.readAt).length;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Notifications ({unread} unread)</h1>
      <button onClick={markAll} className="mb-4 px-3 py-1 bg-neutral-800 rounded">Mark all read</button>
      {msg && <div className="text-red-400 mb-3">{msg}</div>}
      {items.length === 0 && <div className="text-neutral-500">No notifications.</div>}
      {items.map(n => (
        <div key={n.id} className={`wedding-card mb-2 ${n.readAt ? 'opacity-60' : ''}`}>
          <div className="font-bold">{n.title}</div>
          <div className="text-sm text-neutral-400">{n.message}</div>
          {!n.readAt && <button onClick={() => markRead(n.id)} className="mt-2 px-3 py-1 bg-amber-500 text-black rounded text-sm">Mark read</button>}
        </div>
      ))}
    </div>
  );
}
