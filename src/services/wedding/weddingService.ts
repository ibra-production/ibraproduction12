import { db } from '../../firebase';
import { collection, doc, getDocs, addDoc, updateDoc, deleteDoc, query, where, orderBy } from 'firebase/firestore';
import type { WeddingCategory, WeddingProvider } from '../../types';

const CAT = 'weddingCategories';
const PROV = 'weddingProviders';

export async function listCategories(activeOnly = false) {
  // Keep the public active-category query single-field to avoid requiring a
  // composite Firestore index for isActive + order.
  const q = activeOnly
    ? query(collection(db, CAT), where('isActive', '==', true))
    : query(collection(db, CAT));
  const snap = await getDocs(q);
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() } as WeddingCategory))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}

export async function createCategory(data: Omit<WeddingCategory, 'id'>) {
  return addDoc(collection(db, CAT), { ...(data as any), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
}

export async function updateCategory(id: string, data: Partial<WeddingCategory>) {
  return updateDoc(doc(db, CAT, id), { ...data, updatedAt: new Date().toISOString() });
}

export async function deleteCategory(id: string) {
  return deleteDoc(doc(db, CAT, id));
}

export async function listProviders(filters?: { categoryId?: string; wilaya?: string; activeOnly?: boolean; verifiedOnly?: boolean }) {
  let q: any = collection(db, PROV);
  const cons: any[] = [];
  if (filters?.categoryId) cons.push(where('categoryId', '==', filters.categoryId));
  if (filters?.wilaya) cons.push(where('wilaya', '==', filters.wilaya));
  if (filters?.activeOnly) cons.push(where('isActive', '==', true));
  if (filters?.verifiedOnly) cons.push(where('isVerified', '==', true));
  if (cons.length) q = query(q, ...cons);
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...(d.data() as any) } as WeddingProvider));
}

export async function createProvider(data: Omit<WeddingProvider, 'id'>) {
  return addDoc(collection(db, PROV), { ...data, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
}

export async function updateProvider(id: string, data: Partial<WeddingProvider>) {
  return updateDoc(doc(db, PROV, id), { ...data, updatedAt: new Date().toISOString() });
}

export async function deleteProvider(id: string) {
  return deleteDoc(doc(db, PROV, id));
}

