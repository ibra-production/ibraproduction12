import React, { useState } from 'react';
import { auth } from '../../firebase';

export default function WeddingProviderRegistration() {
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [wilaya, setWilaya] = useState('');
  const [commune, setCommune] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState('');

  const submit = async () => {
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Login required');
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/provider/register', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName, phone, wilaya, commune, categoryId, priceDZD: Number(price) }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setMsg('Application submitted.');
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Provider Registration</h1>
      <div className="space-y-3 max-w-md">
        <input value={businessName} onChange={e=>setBusinessName(e.target.value)} placeholder="Business name" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="Phone" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={wilaya} onChange={e=>setWilaya(e.target.value)} placeholder="Wilaya" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={commune} onChange={e=>setCommune(e.target.value)} placeholder="Commune" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={categoryId} onChange={e=>setCategoryId(e.target.value)} placeholder="Category ID" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input type="number" value={price} onChange={e=>setPrice(e.target.value)} placeholder="Price (DZD)" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <button onClick={submit} className="px-4 py-2 bg-amber-500 text-black rounded font-bold">Submit</button>
        {msg && <div className="text-sm">{msg}</div>}
      </div>
    </div>
  );
}

