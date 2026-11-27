import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';

type AppItem = { id: string; businessName: string; ownerUid: string; phone: string; wilaya: string; commune: string; categoryId: string; priceDZD: number; status: string };

export default function WeddingAdminSection() {
  const [apps, setApps] = useState<AppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Not authenticated');
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/admin/applications', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setApps(data.items || []);
    } catch (e: any) { setError(e?.message || 'Failed'); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const approve = async (id: string) => {
    setBusy(id);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Not authenticated');
      const token = await user.getIdToken();
      const res = await fetch(`/api/wedding/admin/applications/${id}/approve`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      await load();
    } catch (e: any) { setError(e?.message || 'Failed'); }
    finally { setBusy(null); }
  };

  const reject = async (id: string) => {
    const reason = (rejectReason[id] || '').trim();
    if (!reason) { setError('Rejection reason required'); return; }
    setBusy(id);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Not authenticated');
      const token = await user.getIdToken();
      const res = await fetch(`/api/wedding/admin/applications/${id}/reject`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      await load();
    } catch (e: any) { setError(e?.message || 'Failed'); }
    finally { setBusy(null); }
  };

  if (loading) return <div className="p-8 text-neutral-400">Loading...</div>;

  return (
    <div className="p-6 space-y-6">
      <h2 className="text-2xl font-bold text-amber-400">IBRA Wedding Management</h2>
      {error && <div className="text-red-400">{error}</div>}
      <h3 className="text-lg font-bold">Pending Applications ({apps.length})</h3>
      {apps.length === 0 && <div className="text-neutral-500">No pending applications.</div>}
      {apps.map(a => (
        <div key={a.id} className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 space-y-2">
          <div className="font-bold">{a.businessName}</div>
          <div className="text-sm text-neutral-400">{a.wilaya} - {a.commune}</div>
          <div className="text-sm">Price: {a.priceDZD} DZD</div>
          <div className="flex gap-2">
            <button disabled={busy === a.id} onClick={() => approve(a.id)} className="px-3 py-1 bg-green-600 text-white rounded">Approve</button>
            <input value={rejectReason[a.id] || ''} onChange={e => setRejectReason(prev => ({ ...prev, [a.id]: e.target.value }))} placeholder="Rejection reason" className="bg-neutral-800 border border-neutral-700 rounded p-1 text-sm" />
            <button disabled={busy === a.id} onClick={() => reject(a.id)} className="px-3 py-1 bg-red-600 text-white rounded">Reject</button>
          </div>
        </div>
      ))}
    </div>
  );
}
