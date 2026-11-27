import type { WeddingProvider } from '../../types';

export interface BudgetInput {
  totalBudgetDZD: number;
  wilaya: string;
  commune: string;
  requiredCategoryIds: string[];
  optionalCategoryIds: string[];
  providers: WeddingProvider[];
  level: 'economy' | 'balanced' | 'vip';
}

export interface BudgetLine {
  categoryId: string;
  provider: WeddingProvider;
  priceDZD: number;
}

export interface BudgetResult {
  level: 'economy' | 'balanced' | 'vip';
  lines: BudgetLine[];
  totalDZD: number;
  remainingDZD: number;
  utilizationPct: number;
  feasible: boolean;
  reason?: string;
  locationNote?: string;
}

function priceOf(p: WeddingProvider) { return typeof p.priceDZD === 'number' && p.priceDZD > 0 ? p.priceDZD : null; }

function candidatesFor(providers: WeddingProvider[], categoryId: string, wilaya: string, commune: string) {
  const inCommune: WeddingProvider[] = [];
  const inWilaya: WeddingProvider[] = [];
  for (const p of providers) {
    if (p.categoryId !== categoryId) continue;
    if (!p.isActive || !p.isVerified) continue;
    if (priceOf(p) === null) continue;
    if (p.commune === commune && p.wilaya === wilaya) inCommune.push(p);
    else if (p.wilaya === wilaya) inWilaya.push(p);
  }
  const ordered = [...inCommune, ...inWilaya];
  const locationNote = inCommune.length === 0 && inWilaya.length > 0 ? 'No providers in selected commune; using same wilaya.' : undefined;
  return { ordered, locationNote };
}

export function runBudgetEngine(input: BudgetInput): BudgetResult {
  const { totalBudgetDZD, wilaya, commune, requiredCategoryIds, optionalCategoryIds, providers, level } = input;
  const allCats = [...new Set([...requiredCategoryIds, ...optionalCategoryIds.filter(c => !requiredCategoryIds.includes(c))])];
  const lines: BudgetLine[] = [];
  let total = 0;
  let locationNote: string | undefined;

  const pick = (catId: string, pool: WeddingProvider[]) => {
    if (pool.length === 0) return null;
    if (level === 'economy') return [...pool].sort((a, b) => (priceOf(a)! - priceOf(b)!))[0];
    if (level === 'vip') return [...pool].sort((a, b) => (priceOf(b)! - priceOf(a)!))[0];
    const sorted = [...pool].sort((a, b) => priceOf(a)! - priceOf(b)!);
    return sorted[Math.floor(sorted.length / 2)];
  };

  for (const catId of allCats) {
    const { ordered, locationNote: note } = candidatesFor(providers, catId, wilaya, commune);
    if (note) locationNote = note;
    if (ordered.length === 0) continue;

    if (level === 'vip' && requiredCategoryIds.includes(catId)) {
      const sorted = [...ordered].sort((a, b) => priceOf(b)! - priceOf(a)!);
      let chosen: WeddingProvider | null = null;
      for (const p of sorted) {
        const pr = priceOf(p)!;
        if (total + pr <= totalBudgetDZD) { chosen = p; break; }
      }
      if (!chosen) {
        const cheapest = [...ordered].sort((a, b) => priceOf(a)! - priceOf(b)!)[0];
        if (cheapest && total + priceOf(cheapest)! <= totalBudgetDZD) chosen = cheapest;
      }
      if (chosen) {
        const pr = priceOf(chosen)!;
        lines.push({ categoryId: catId, provider: chosen, priceDZD: pr });
        total += pr;
      }
      continue;
    }

    const chosen = pick(catId, ordered);
    if (!chosen) continue;
    const price = priceOf(chosen)!;
    if (total + price <= totalBudgetDZD) {
      lines.push({ categoryId: catId, provider: chosen, priceDZD: price });
      total += price;
    } else if (requiredCategoryIds.includes(catId)) {
      const cheapest = [...ordered].sort((a, b) => priceOf(a)! - priceOf(b)!)[0];
      if (cheapest && total + priceOf(cheapest)! <= totalBudgetDZD) {
        lines.push({ categoryId: catId, provider: cheapest, priceDZD: priceOf(cheapest)! });
        total += priceOf(cheapest)!;
      }
    }
  }

  const remaining = Math.max(0, totalBudgetDZD - total);
  const utilization = totalBudgetDZD > 0 ? Math.round((total / totalBudgetDZD) * 100) : 0;
  const missingRequired = requiredCategoryIds.filter(c => !lines.some(l => l.categoryId === c));
  const feasible = missingRequired.length === 0 && total <= totalBudgetDZD;
  const reason = !feasible
    ? (missingRequired.length > 0 ? 'Some required services could not be covered within budget.' : 'Total exceeds budget.')
    : undefined;

  return { level, lines, totalDZD: total, remainingDZD: remaining, utilizationPct: utilization, feasible, reason, locationNote };
}
