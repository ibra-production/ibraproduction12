import React, { useEffect, useState } from 'react';
import { loadDraft } from '../../services/wedding/weddingDraftService';
import { auth } from '../../firebase';
import type { WeddingBudget } from '../../types';

export default function WeddingDashboard() {
  const [draft, setDraft] = useState<WeddingBudget | null>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadDraft().then(setDraft).catch(() => {}).finally(() => setLoading(false));
    (async () => {
      try {
        const user = auth.currentUser;
        if (!user) return;
        const token = await user.getIdToken();
        const res = await fetch('/api/wedding/customer/bookings', { headers: { Authorization: `Bearer ${token}` } });
        const data = await res.json();
        if (res.ok) setBookings(data.items || []);
        const res2 = await fetch('/api/wedding/expenses', { headers: { Authorization: `Bearer ${token}` } });
        const data2 = await res2.json();
        if (res2.ok) setExpenses(data2.items || []);
      } catch {}
    })();
  }, []);

  if (loading) return <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">Loading...</div>;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Wedding Dashboard</h1>
      {draft ? (
        <div className="space-y-2 text-sm mb-6">
          <div>Wilaya: {draft.wilaya}</div>
          <div>Commune: {draft.commune}</div>
          <div>Date: {draft.date}</div>
          <div>Budget: {draft.totalBudgetDZD} DZD</div>
          <div>Selected categories: {draft.selectedCategoryIds?.length || 0}</div>
        </div>
      ) : (
        <div className="text-neutral-400 mb-6">No planning draft yet. <a href="/wedding/planner" className="text-amber-400">Start planning</a></div>
      )}
      <h2 className="text-lg font-bold mb-2">Financial Summary</h2>
      <div className="text-sm space-y-1 mb-6">
        <div>Committed unpaid: {expenses.filter(e => e.status === 'committed').reduce((s, e) => s + (e.amountDZD || 0), 0)} DZD</div>
        <div>Paid: {expenses.filter(e => e.status === 'paid').reduce((s, e) => s + (e.amountDZD || 0), 0)} DZD</div>
        <div>Total commitments: {expenses.filter(e => e.status !== 'cancelled').reduce((s, e) => s + (e.amountDZD || 0), 0)} DZD</div>
      </div>
      {bookings.length === 0 && <div className="text-neutral-500">No bookings.</div>}
      {bookings.map(b => (
        <div key={b.id} className="wedding-card mb-2">
          <div>{b.date} {b.start}-{b.end}</div>
          <div className="text-sm text-neutral-400">Status: {b.status}</div>
        </div>
      ))}
      <div className="mt-6 flex gap-3">
        <a href="/wedding/planner" className="px-3 py-2 bg-neutral-800 rounded">Planner</a>
        <a href="/wedding/services" className="px-3 py-2 bg-neutral-800 rounded">Services</a>
        <a href="/wedding/budget" className="px-3 py-2 bg-neutral-800 rounded">Budget</a>
      </div>
    </div>
  );
}
