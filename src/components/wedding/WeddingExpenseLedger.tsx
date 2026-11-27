import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';

export default function WeddingExpenseLedger() {
  const [expenses, setExpenses] = useState<any[]>([]);
  const [budgetId, setBudgetId] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/expenses', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (res.ok) setExpenses(data.items || []);
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  useEffect(() => { load(); }, []);

  const addManual = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const res = await fetch('/api/wedding/expenses/manual', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ budgetId, category, description, amountDZD: Number(amount) }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed');
      setMsg('Added');
      await load();
    } catch (e: any) { setMsg(e?.message || 'Failed'); }
  };

  const committedUnpaid = expenses.filter(e => e.status === 'committed').reduce((s, e) => s + (e.amountDZD || 0), 0);
  const paid = expenses.filter(e => e.status === 'paid').reduce((s, e) => s + (e.amountDZD || 0), 0);
  const total = committedUnpaid + paid;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-6">
      <h1 className="text-2xl font-bold text-amber-400 mb-4">Expense Ledger</h1>
      <div className="wedding-card mb-4">
        <div>Committed unpaid: {committedUnpaid} DZD</div>
        <div>Paid: {paid} DZD</div>
        <div>Total commitments: {total} DZD</div>
      </div>
      <div className="space-y-3 max-w-md mb-6">
        <input value={budgetId} onChange={e => setBudgetId(e.target.value)} placeholder="Budget ID" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={category} onChange={e => setCategory(e.target.value)} placeholder="Category" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input value={description} onChange={e => setDescription(e.target.value)} placeholder="Description" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <input type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="Amount DZD" className="w-full bg-neutral-900 border border-neutral-800 rounded p-2" />
        <button onClick={addManual} className="px-4 py-2 bg-amber-500 text-black rounded font-bold">Add Manual Expense</button>
        {msg && <div className="text-sm">{msg}</div>}
      </div>
      {expenses.map(e => (
        <div key={e.id} className="wedding-card mb-2">
          <div className="font-bold">{e.description}</div>
          <div className="text-sm text-neutral-400">{e.category} — {e.source}</div>
          <div className="text-amber-400">{e.amountDZD} DZD ({e.status})</div>
        </div>
      ))}
    </div>
  );
}
