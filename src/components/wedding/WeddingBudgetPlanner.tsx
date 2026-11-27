import React, { useEffect, useState } from 'react';
import { listCategories, listProviders } from '../../services/wedding/weddingService';
import { runBudgetEngine } from '../../services/wedding/budgetEngine';
import { saveDraft } from '../../services/wedding/weddingDraftService';
import type { WeddingCategory, WeddingProvider } from '../../types';

export default function WeddingBudgetPlanner() {
  const [cats, setCats] = useState<WeddingCategory[]>([]);
  const [providers, setProviders] = useState<WeddingProvider[]>([]);
  const [wilaya, setWilaya] = useState('');
  const [commune, setCommune] = useState('');
  const [budget, setBudget] = useState('');
  const [required, setRequired] = useState<string[]>([]);
  const [optional, setOptional] = useState<string[]>([]);
  const [level, setLevel] = useState<'economy' | 'balanced' | 'vip'>('balanced');
  const [result, setResult] = useState<ReturnType<typeof runBudgetEngine> | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    listCategories(true).then(setCats).catch(() => {});
    listProviders({ activeOnly: true, verifiedOnly: true }).then(setProviders).catch(() => {});
  }, []);

  const generate = () => {
    const b = Number(budget);
    if (!wilaya || !commune || !Number.isFinite(b) || b <= 0) { setMsg('Enter wilaya, commune and valid budget (DZD).'); return; }
    const r = runBudgetEngine({ totalBudgetDZD: b, wilaya, commune, requiredCategoryIds: required, optionalCategoryIds: optional, providers, level });
    setResult(r);
    setMsg(r.feasible ? '' : (r.reason || 'Not feasible'));
  };

  const removeOptional = (catId: string) => {
    const newOptional = optional.filter(x => x !== catId);
    setOptional(newOptional);
    setTimeout(() => {
      const b = Number(budget);
      if (!wilaya || !commune || !Number.isFinite(b) || b <= 0) return;
      const r = runBudgetEngine({ totalBudgetDZD: b, wilaya, commune, requiredCategoryIds: required, optionalCategoryIds: newOptional, providers, level });
      setResult(r);
      setMsg(r.feasible ? '' : (r.reason || 'Not feasible'));
    }, 0);
  };

  const replaceProvider = (categoryId: string, providerId: string) => {
    if (!result) return;
    const p = providers.find(x => x.id === providerId);
    if (!p) return;
    const price = typeof p.priceDZD === 'number' && p.priceDZD > 0 ? p.priceDZD : null;
    if (price === null) return;
    const newLines = result.lines.map(l => l.categoryId === categoryId ? { categoryId, provider: p, priceDZD: price } : l);
    const total = newLines.reduce((s, l) => s + l.priceDZD, 0);
    if (total > Number(budget)) { setMsg('Replacement exceeds budget.'); return; }
    setResult({ ...result, lines: newLines, totalDZD: total, remainingDZD: Number(budget) - total, utilizationPct: Math.round((total / Number(budget)) * 100) });
    setMsg('');
  };

  const save = async () => {
    if (!result) return;
    try {
      await saveDraft({ wilaya, commune, date: '', totalBudgetDZD: Number(budget), selectedCategoryIds: [...required, ...optional], selectedProviderIds: result.lines.map(l => l.provider.id), recommendationLevel: level, calculatedTotalDZD: result.totalDZD, remainingBudgetDZD: result.remainingDZD });
      setMsg('Plan saved.');
    } catch (e: any) { setMsg(e?.message || 'Save failed'); }
  };

  const toggle = (id: string, list: string[], setter: (v: string[]) => void) => setter(list.includes(id) ? list.filter(x => x !== id) : [...list, id]);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Budget Planner</h1>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
        <input value={wilaya} onChange={e => setWilaya(e.target.value)} placeholder="Wilaya" className="bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={commune} onChange={e => setCommune(e.target.value)} placeholder="Commune" className="bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input type="number" value={budget} onChange={e => setBudget(e.target.value)} placeholder="Budget (DZD)" className="bg-neutral-900 border border-neutral-800 rounded p-2" />
        <select value={level} onChange={e => setLevel(e.target.value as any)} className="bg-neutral-900 border border-neutral-800 rounded p-2">
          <option value="economy">Economy</option>
          <option value="balanced">Balanced</option>
          <option value="vip">VIP</option>
        </select>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
        <div>
          <h3 className="font-bold mb-2">Required categories</h3>
          {cats.map(c => <label key={c.id} className="block text-sm"><input type="checkbox" checked={required.includes(c.id)} onChange={() => toggle(c.id, required, setRequired)} /> <span className="ml-2">{c.nameAr || c.slug}</span></label>)}
        </div>
        <div>
          <h3 className="font-bold mb-2">Optional categories</h3>
          {cats.map(c => <label key={c.id} className="block text-sm"><input type="checkbox" checked={optional.includes(c.id)} onChange={() => toggle(c.id, optional, setOptional)} /> <span className="ml-2">{c.nameAr || c.slug}</span></label>)}
        </div>
      </div>
      <button onClick={generate} className="px-4 py-2 bg-amber-500 text-black rounded font-bold">Generate</button>
      {msg && <div className="mt-3 text-sm text-red-400">{msg}</div>}

      {result && (
        <div className="mt-6 space-y-4">
          <div className="wedding-card">
            <div>Total: {result.totalDZD} DZD</div>
            <div>Remaining: {result.remainingDZD} DZD</div>
            <div>Utilization: {result.utilizationPct}%</div>
            {result.locationNote && <div className="text-xs text-yellow-400">{result.locationNote}</div>}
            {result.reason && <div className="text-xs text-red-400">{result.reason}</div>}
            <div className="text-xs text-neutral-500">Availability requires confirmation from the provider.</div>
          </div>
          {result.lines.map(l => (
            <div key={l.categoryId} className="wedding-card">
              <div className="font-bold">{l.provider.businessName}</div>
              <div className="text-sm text-neutral-400">{l.provider.wilaya} - {l.provider.commune}</div>
              <div className="text-amber-400">{l.priceDZD} DZD</div>
              <select onChange={e => replaceProvider(l.categoryId, e.target.value)} className="mt-2 bg-neutral-900 border border-neutral-800 rounded p-1 text-sm">
                <option value="">Replace provider</option>
                {providers.filter(p => p.categoryId === l.categoryId).map(p => <option key={p.id} value={p.id}>{p.businessName} - {p.priceDZD} DZD</option>)}
              </select>
              {optional.includes(l.categoryId) && (
                <button onClick={() => removeOptional(l.categoryId)} className="mt-2 ml-2 px-3 py-1 bg-red-900 text-white rounded text-sm">Remove optional</button>
              )}
            </div>
          ))}
          <button onClick={save} className="px-4 py-2 bg-neutral-800 rounded">Save Plan</button>
        </div>
      )}
    </div>
  );
}
