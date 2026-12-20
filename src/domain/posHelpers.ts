import type { UserRole } from '../types/pharmacy.ts';

export function clampCartPackQuantity(
  desiredPackQty: number,
  unitsPerPack: number,
  maxAvailableBaseUnits: number
): { packQty: number; baseUnits: number; maxPackQty: number } {
  const safeUnitsPerPack = Math.max(1, Math.round(unitsPerPack || 1));
  const safeMaxBase = Math.max(0, Math.floor(maxAvailableBaseUnits || 0));
  const maxPackQty = Math.max(1, Math.floor(safeMaxBase / safeUnitsPerPack));
  const clampedPack = Math.max(
    1,
    Math.min(maxPackQty, Math.round(Number.isFinite(desiredPackQty) ? desiredPackQty : 1))
  );
  return {
    packQty: clampedPack,
    baseUnits: clampedPack * safeUnitsPerPack,
    maxPackQty,
  };
}

export function stepCartPackQuantity(
  currentPackQty: number,
  delta: -1 | 1,
  unitsPerPack: number,
  maxAvailableBaseUnits: number
): { packQty: number; baseUnits: number; maxPackQty: number } {
  return clampCartPackQuantity(currentPackQty + delta, unitsPerPack, maxAvailableBaseUnits);
}

export function nextSearchHighlightIndex(
  currentIndex: number,
  direction: 'up' | 'down' | 'reset',
  totalItems: number
): number {
  if (totalItems <= 0 || direction === 'reset') return -1;
  if (direction === 'down') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % totalItems;
  }
  // 'up'
  return currentIndex <= 0 ? totalItems - 1 : currentIndex - 1;
}

export function getDiscountPermissionState(role: UserRole | null | undefined): {
  allowed: boolean;
  reasonKey: 'pos.discountHint' | 'pos.discountLocked';
} {
  if (role === 'owner') {
    return { allowed: true, reasonKey: 'pos.discountHint' };
  }
  return { allowed: false, reasonKey: 'pos.discountLocked' };
}
