/**
 * Catalogue API Client
 * Calls authenticated Cloud Functions via Firebase SDK httpsCallable (asia-northeast1).
 */

import { callBackend } from '../services/functionsClient.ts';

export interface CatalogueMedicine {
  catalogueId: string;
  name: string;
  genericName: string;
  strength: string;
  dosageForm: string;
  manufacturer: string;
  packSize: string;
  unitsPerPack: number;
  mrpPaise: number | null;
  barcodes?: string[];
  isDiscontinued?: boolean;
  verified: boolean;
  source: string;
  productId: string | null;
  origin?: 'firestore_catalogue' | 'reference_index';
  score?: number;
  warnings?: string[];
}

export interface CatalogueOverrides {
  mrpPaise?: number;
  gstPercent?: 0 | 5 | 12 | 18;
  lowStockThreshold?: number;
  isScheduleH?: boolean;
}

export interface ManualMedicineFields {
  catalogueId?: string;
  source?: 'pharmacy_entered' | 'catalogue' | 'imported' | 'pharmacist_confirmed_photo';
  name: string;
  genericName: string;
  strength: string;
  dosageForm: 'tablet' | 'capsule' | 'syrup' | 'injection' | 'cream' | 'drops' | 'other';
  manufacturer: string;
  packSize: string;
  unitsPerPack: number;
  mrpPaise: number;
  gstPercent: 0 | 5 | 12 | 18;
  lowStockThreshold?: number;
  isScheduleH?: boolean;
  barcodes?: string[];
}

export interface BulkImportProductRow {
  name: string;
  genericName: string;
  strength: string;
  dosageForm: 'tablet' | 'capsule' | 'syrup' | 'injection' | 'cream' | 'drops' | 'other';
  manufacturer: string;
  packSize: string;
  unitsPerPack: number;
  mrpPaise: number;
  gstPercent: 0 | 5 | 12 | 18;
  isScheduleH: boolean;
  lowStockThreshold: number;
  barcode?: string;
  catalogueId?: string;
}

export interface BulkImportResult {
  success: boolean;
  importedCount: number;
  skippedDuplicates: Array<{ rowName: string; barcode: string; reason: string }>;
  createdProductIds: string[];
}

export async function searchMedicinesApi(
  pharmacyId: string,
  query: string,
  limit: number = 20
): Promise<CatalogueMedicine[]> {
  const res = await callBackend<
    { pharmacyId: string; query: string; limit: number },
    { results: CatalogueMedicine[] }
  >('searchMedicines', { pharmacyId, query, limit });
  return res.results || [];
}

export async function addFromCatalogueApi(
  pharmacyId: string,
  catalogueId: string,
  overrides?: CatalogueOverrides
): Promise<{ productId: string; alreadyExisted?: boolean }> {
  return await callBackend<
    { pharmacyId: string; catalogueId: string; overrides?: CatalogueOverrides },
    { productId: string; alreadyExisted?: boolean }
  >('addFromCatalogue', { pharmacyId, catalogueId, overrides });
}

export async function createManualMedicineApi(
  pharmacyId: string,
  fields: ManualMedicineFields
): Promise<{ productId: string; success?: boolean }> {
  return await callBackend<
    { pharmacyId: string; fields: ManualMedicineFields },
    { productId: string; success?: boolean }
  >('createManualMedicine', { pharmacyId, fields });
}

export async function bulkImportPharmacyProductsApi(
  pharmacyId: string,
  rows: BulkImportProductRow[]
): Promise<BulkImportResult> {
  const chunkSize = 120;
  let importedCount = 0;
  const skippedDuplicates: Array<{ rowName: string; barcode: string; reason: string }> = [];
  const createdProductIds: string[] = [];

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const res = await callBackend<
      { pharmacyId: string; rows: BulkImportProductRow[] },
      BulkImportResult
    >('bulkImportPharmacyProducts', { pharmacyId, rows: chunk });
    importedCount += res.importedCount || 0;
    if (Array.isArray(res.skippedDuplicates)) {
      skippedDuplicates.push(...res.skippedDuplicates);
    }
    if (Array.isArray(res.createdProductIds)) {
      createdProductIds.push(...res.createdProductIds);
    }
  }

  return {
    success: true,
    importedCount,
    skippedDuplicates,
    createdProductIds,
  };
}

