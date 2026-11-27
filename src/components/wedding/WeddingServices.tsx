import React, { useEffect, useState } from 'react';
import { listCategories, listProviders } from '../../services/wedding/weddingService';
import type { WeddingCategory, WeddingProvider } from '../../types';

export default function WeddingServices() {
  const [cats, setCats] = useState<WeddingCategory[]>([]);
  const [providers, setProviders] = useState<WeddingProvider[]>([]);
  const [catFilter, setCatFilter] = useState('');
  const [wilaya, setWilaya] = useState('');

  useEffect(() => {
    listCategories(true).then(setCats).catch(() => {});
    listProviders({ activeOnly: true, verifiedOnly: true }).then(setProviders).catch(() => {});
  }, []);

  const filtered = providers.filter(p => (catFilter ? p.categoryId === catFilter : true) && (wilaya ? p.wilaya === wilaya : true));

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Service Catalog</h1>
      <div className="flex gap-3 mb-4">
        <select value={catFilter} onChange={e => setCatFilter(e.target.value)} className="bg-neutral-900 border border-neutral-800 rounded p-2">
          <option value="">All categories</option>
          {cats.map(c => <option key={c.id} value={c.id}>{c.nameAr || c.slug}</option>)}
        </select>
        <input value={wilaya} onChange={e => setWilaya(e.target.value)} placeholder="Wilaya" className="bg-neutral-900 border border-neutral-800 rounded p-2" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {filtered.map(p => (
          <a key={p.id} href={`/wedding/providers/${p.id}`} className="wedding-card block">
            <div className="font-bold">{p.businessName}</div>
            <div className="text-sm text-neutral-400">{p.wilaya} - {p.commune}</div>
            <div className="text-amber-400 mt-2">{p.priceDZD} DZD</div>
            {p.isVerified && <div className="text-xs text-green-400 mt-1">Verified</div>}
          </a>
        ))}
        {filtered.length === 0 && <div className="text-neutral-500">No providers found.</div>}
      </div>
    </div>
  );
}
