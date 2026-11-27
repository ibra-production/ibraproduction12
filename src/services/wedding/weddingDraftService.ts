import React, { useEffect, useState } from 'react';
import { auth } from '../../firebase';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import type { WeddingBudget } from '../../types';

const DRAFT_COLLECTION = 'weddingBudgets';

export async function saveDraft(draft: Omit<WeddingBudget, 'id' | 'userId' | 'createdAt'>) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not authenticated');
  const id = user.uid;
  await setDoc(doc(db, DRAFT_COLLECTION, id), {
    ...draft,
    userId: user.uid,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }, { merge: true });
  return id;
}

export async function loadDraft(): Promise<WeddingBudget | null> {
  const user = auth.currentUser;
  if (!user) return null;
  const snap = await getDoc(doc(db, DRAFT_COLLECTION, user.uid));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() } as WeddingBudget;
}
