import React, { useEffect, useState } from 'react';
import { listCategories } from '../../services/wedding/weddingService';
import { saveDraft, loadDraft } from '../../services/wedding/weddingDraftService';
import type { WeddingCategory } from '../../types';

const WILAYAS = ['Alger', 'Oran', 'Constantine'];

export default function WeddingPlanner() {
  const [step, setStep] = useState(1);
  const [wilaya, setWilaya] = useState('');
  const [commune, setCommune] = useState('');
  const [date, setDate] = useState('');
  const [budget, setBudget] = useState('');
  const [cats, setCats] = useState<WeddingCategory[]>([]);
  const [selectedCats, setSelectedCats] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => { listCategories(true).then(setCats).catch(() => {}); }, []);

  useEffect(() => {
    loadDraft().then(d => {
      if (d) {
        setWilaya(d.wilaya || '');
        setCommune(d.commune || '');
        setDate(d.date || '');
        setBudget(String(d.totalBudgetDZD || ''));
        setSelectedCats(d.selectedCategoryIds || []);
      }
    }).catch(() => {});
  }, []);

  const next = () => setStep(s => Math.min(7, s + 1));
  const prev = () => setStep(s => Math.max(1, s - 1));

  const save = async () => {
    if (!wilaya || !commune) { setMsg('Wilaya and Commune are required.'); return; }
    if (!date) { setMsg('Wedding date is required.'); return; }
    const b = Number(budget);
    if (!Number.isFinite(b) || b <= 0) { setMsg('Budget must be a positive number (DZD).'); return; }
    setSaving(true); setMsg('');
    try {
      await saveDraft({ wilaya, commune, date, totalBudgetDZD: b, selectedCategoryIds: selectedCats });
      setMsg('Draft saved.');
    } catch (e: any) { setMsg(e?.message || 'Save failed'); }
    finally { setSaving(false); }
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Wedding Planner</h1>
      <div className="text-sm text-neutral-400 mb-4">Step {step} of 7</div>
      {step === 1 && (
        <select value={wilaya} onChange={e => setWilaya(e.target.value)} className="bg-neutral-900 border border-neutral-800 rounded p-2">
          <option value="">Select Wilaya</option>
          {WILAYAS.map(w => <option key={w} value={w}>{w}</option>)}
        </select>
      )}
      {step === 2 && <input value={commune} onChange={e => setCommune(e.target.value)} placeholder="Commune" className="bg-neutral-900 border border-neutral-800 rounded p-2" />}
      {step === 3 && <input type="date" value={date} onChange={e => setDate(e.target.value)} className="bg-neutral-900 border border-neutral-800 rounded p-2" />}
      {step === 4 && <input type="number" value={budget} onChange={e => setBudget(e.target.value)} placeholder="Budget (DZD)" className="bg-neutral-900 border border-neutral-800 rounded p-2" />}
      {step === 5 && (
        <div className="space-y-2">
          {cats.map(c => (
            <label key={c.id} className="block">
              <input type="checkbox" checked={selectedCats.includes(c.id)} onChange={e => setSelectedCats(prev => e.target.checked ? [...prev, c.id] : prev.filter(x => x !== c.id))} />
              <span className="ml-2">{c.nameAr || c.slug}</span>
            </label>
          ))}
        </div>
      )}
      {step === 6 && (
        <div className="text-sm space-y-1">
          <div>Wilaya: {wilaya}</div>
          <div>Commune: {commune}</div>
          <div>Date: {date}</div>
          <div>Budget: {budget} DZD</div>
          <div>Categories: {selectedCats.length}</div>
        </div>
      )}
      {step === 7 && (
        <div>
          <button onClick={save} disabled={saving} className="px-4 py-2 bg-amber-500 text-black rounded font-bold">{saving ? 'Saving...' : 'Save Draft'}</button>
          {msg && <div className="mt-2 text-sm">{msg}</div>}
        </div>
      )}
      <div className="mt-6 flex gap-3">
        <button onClick={prev} disabled={step === 1} className="px-3 py-2 bg-neutral-800 rounded">Back</button>
        <button onClick={next} disabled={step === 7} className="px-3 py-2 bg-neutral-800 rounded">Next</button>
      </div>
    </div>
  );
}
