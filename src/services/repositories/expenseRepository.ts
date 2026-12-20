import { collection, limit, query, where } from 'firebase/firestore';
import { db } from '../../firebase.ts';
import type {
  LedgerPaymentMode,
  OperatingExpense,
  OperatingExpenseCategory,
} from '../../types/pharmacy.ts';
import { callBackend } from '../functionsClient.ts';
import { subscribeQuery, type FirestoreSyncError } from './firestoreUtils.ts';

export interface RecordOperatingExpensePayload {
  pharmacyId: string;
  branchId?: string | null;
  expenseDate: string;
  category: OperatingExpenseCategory;
  description: string;
  vendorName?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
  idempotencyKey: string;
}

export interface VoidOperatingExpensePayload {
  pharmacyId: string;
  expenseId: string;
  voidReason: string;
}

export function subscribeOperatingExpenses(
  pharmacyId: string,
  onData: (expenses: OperatingExpense[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(
    collection(db, 'operatingExpenses'),
    where('pharmacyId', '==', pharmacyId),
    limit(500)
  );
  return subscribeQuery<OperatingExpense & Record<string, unknown>>(
    q,
    `operatingExpenses?pharmacyId=${pharmacyId}`,
    'expenseId',
    (rows) => {
      const sorted = [...rows].sort((a, b) =>
        (b.expenseDate || b.createdAt || '').localeCompare(a.expenseDate || a.createdAt || '')
      );
      onData(sorted);
    },
    onError
  );
}

export async function recordOperatingExpenseRemote(
  payload: RecordOperatingExpensePayload
): Promise<{
  success: boolean;
  expenseId: string;
  voucherNumber: string;
  amountPaise: number;
}> {
  return callBackend<
    RecordOperatingExpensePayload,
    { success: boolean; expenseId: string; voucherNumber: string; amountPaise: number }
  >('recordOperatingExpense', payload);
}

export async function voidOperatingExpenseRemote(
  payload: VoidOperatingExpensePayload
): Promise<{ success: boolean; expenseId: string; status: 'voided' }> {
  return callBackend<
    VoidOperatingExpensePayload,
    { success: boolean; expenseId: string; status: 'voided' }
  >('voidOperatingExpense', payload);
}
