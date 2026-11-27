import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';

export default function WeddingProviderDashboard() {
  const [profile, setProfile] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState<any>({});

  useEffect(() => {
    (async () => {
      try {
        const user = auth.currentUser;
        if (!user) return;
        const token = await user.getIdToken();
        const res = await fetch('/api/wedding/provider/me', { headers: { Authorization: `Bearer ${token}` } });
        const data = await res.json();
        if (res.ok) { setProfile(data); setForm(data); }
        else setMsg(data?.error || 'Failed');
      } finally { setLoading(false); }
    })();
  }, []);

  const save = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/provider/me', { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setMsg('Saved');
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  if (loading) return <div className="p-6 text-neutral-400">Loading...</div>;
  if (!profile) return <div className="p-6 text-neutral-400">{msg || 'Not a provider.'}</div>;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Provider Dashboard</h1>
      <div className="space-y-3 max-w-md">
        <input value={form.businessName || ''} onChange={e => setForm({ ...form, businessName: e.target.value })} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <textarea value={form.description || ''} onChange={e => setForm({ ...form, description: e.target.value })} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={form.wilaya || ''} onChange={e => setForm({ ...form, wilaya: e.target.value })} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={form.commune || ''} onChange={e => setForm({ ...form, commune: e.target.value })} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input type="number" value={form.priceDZD || ''} onChange={e => setForm({ ...form, priceDZD: Number(e.target.value) })} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <textarea value={form.conditions || ''} onChange={e => setForm({ ...form, conditions: e.target.value })} className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <button onClick={save} className="px-4 py-2 bg-amber-500 text-black rounded font-bold">Save</button>
        {msg && <div className="text-sm">{msg}</div>}
      </div>
    </div>
  );
}
