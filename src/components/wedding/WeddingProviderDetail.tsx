import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import type { WeddingProvider } from '../../types';

export default function WeddingProviderDetail({ id }: { id: string }) {
  const [provider, setProvider] = useState<WeddingProvider | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'weddingProviders', id));
        if (snap.exists()) setProvider({ id: snap.id, ...snap.data() } as WeddingProvider);
      } finally { setLoading(false); }
    })();
  }, [id]);

  if (loading) return <div className="p-6 text-neutral-400">Loading...</div>;
  if (!provider) return <div className="p-6 text-neutral-400">Provider not found.</div>;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400">{provider.businessName}</h1>
      <p className="text-neutral-400 mt-2">{provider.description}</p>
      <div className="mt-4 text-sm space-y-1">
        <div>Location: {provider.wilaya} - {provider.commune}</div>
        <div>Price: {provider.priceDZD} DZD</div>
        <div>Verified: {provider.isVerified ? 'Yes' : 'No'}</div>
        {provider.conditions && <div>Conditions: {provider.conditions}</div>}
      </div>
      {provider.portfolioImages?.length ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-6">
          {provider.portfolioImages.map((img, i) => <img key={i} src={img} alt="" className="rounded" />)}
        </div>
      ) : null}
    </div>
  );
}
