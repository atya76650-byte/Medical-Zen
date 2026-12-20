/**
 * Streams `server-data/indian_medicines_250k.csv.gz` into Neon PostgreSQL
 * `manufacturers` and `medicines` tables with idempotent batched upserts.
 *
 * Usage:
 *   npx tsx scripts/import-medicines-to-postgres.ts --dry-run
 *   DATABASE_URL_UNPOOLED="postgres://..." npx tsx scripts/import-medicines-to-postgres.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import pg from 'pg';
import {
  inferIndexedDosageForm,
  parseCompositionAndStrength,
  parseCsvLineFast,
} from '../server/medicineIndex.ts';
import { normalizeText, parsePackUnits } from '../src/domain/medicineMatcher.ts';

const { Pool } = pg;

interface MedicineImportRow {
  sourceCatalogueId: string;
  name: string;
  nameLower: string;
  brandStem: string;
  genericName: string;
  genericNameLower: string;
  strength: string;
  dosageForm: string;
  manufacturer: string;
  packSize: string;
  unitsPerPack: number;
  mrpPaise: number;
  isDiscontinued: boolean;
}

const isDryRun = process.argv.includes('--dry-run');
const BATCH_SIZE = 500;
const DATASET_PATH = path.resolve(process.cwd(), 'server-data/indian_medicines_250k.csv.gz');

async function flushBatch(pool: pg.Pool, batch: MedicineImportRow[], importBatchId: string): Promise<void> {
  if (batch.length === 0) return;

  const uniqueManufacturers = Array.from(
    new Set(batch.map((r) => r.manufacturer.trim()).filter(Boolean))
  );
  const mfgIdMap = new Map<string, string>();

  if (uniqueManufacturers.length > 0) {
    const namesLower = uniqueManufacturers.map((n) => n.toLowerCase());
    await pool.query(
      `INSERT INTO manufacturers (name, name_lower)
       SELECT DISTINCT u.name, u.name_lower
       FROM unnest($1::text[], $2::text[]) AS u(name, name_lower)
       ON CONFLICT (name_lower) DO NOTHING`,
      [uniqueManufacturers, namesLower]
    );
    const { rows } = await pool.query<{ id: string; name_lower: string }>(
      `SELECT id, name_lower FROM manufacturers WHERE name_lower = ANY($1::text[])`,
      [namesLower]
    );
    for (const row of rows) {
      mfgIdMap.set(row.name_lower, row.id);
    }
  }

  await pool.query(
    `INSERT INTO medicines (
       source_catalogue_id, manufacturer_id, name, name_lower, brand_stem,
       generic_name, generic_name_lower, strength, dosage_form, pack_size,
       units_per_pack, mrp_paise, is_discontinued, source, import_batch_id
     )
     SELECT * FROM unnest(
       $1::text[], $2::uuid[], $3::text[], $4::text[], $5::text[],
       $6::text[], $7::text[], $8::text[], $9::dosage_form[], $10::text[],
       $11::int[], $12::int[], $13::boolean[], $14::text[], $15::text[]
     )
     ON CONFLICT (source_catalogue_id) DO UPDATE SET
       manufacturer_id = EXCLUDED.manufacturer_id,
       name = EXCLUDED.name,
       name_lower = EXCLUDED.name_lower,
       brand_stem = EXCLUDED.brand_stem,
       generic_name = EXCLUDED.generic_name,
       generic_name_lower = EXCLUDED.generic_name_lower,
       strength = EXCLUDED.strength,
       dosage_form = EXCLUDED.dosage_form,
       pack_size = EXCLUDED.pack_size,
       units_per_pack = EXCLUDED.units_per_pack,
       mrp_paise = EXCLUDED.mrp_paise,
       is_discontinued = EXCLUDED.is_discontinued,
       updated_at = now()`,
    [
      batch.map((r) => r.sourceCatalogueId),
      batch.map((r) => mfgIdMap.get(r.manufacturer.trim().toLowerCase()) ?? null),
      batch.map((r) => r.name),
      batch.map((r) => r.nameLower),
      batch.map((r) => r.brandStem),
      batch.map((r) => r.genericName),
      batch.map((r) => r.genericNameLower),
      batch.map((r) => r.strength),
      batch.map((r) => r.dosageForm),
      batch.map((r) => r.packSize),
      batch.map((r) => r.unitsPerPack),
      batch.map((r) => r.mrpPaise),
      batch.map((r) => r.isDiscontinued),
      batch.map(() => 'indian_medicines_250k'),
      batch.map(() => importBatchId),
    ]
  );
}

async function main(): Promise<void> {
  if (!fs.existsSync(DATASET_PATH)) {
    throw new Error(`Medicine dataset not found at ${DATASET_PATH}`);
  }

  const dbUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '';
  if (!isDryRun && !dbUrl) {
    throw new Error('Set DATABASE_URL_UNPOOLED (or pass --dry-run) before running import.');
  }

  const pool = isDryRun ? null : new Pool({ connectionString: dbUrl, max: 3 });
  const importBatchId = `import_${new Date().toISOString().slice(0, 10)}`;

  const gunzip = fs.createReadStream(DATASET_PATH).pipe(zlib.createGunzip());
  const rl = readline.createInterface({ input: gunzip, crlfDelay: Infinity });

  let headerSkipped = false;
  let totalParsed = 0;
  let discontinuedCount = 0;
  let batch: MedicineImportRow[] = [];

  for await (const line of rl) {
    if (!headerSkipped) {
      headerSkipped = true;
      continue;
    }
    if (!line.trim()) continue;
    const cols = parseCsvLineFast(line);
    const id = (cols[0] || '').trim();
    const name = (cols[1] || '').trim();
    if (!id || !name) continue;

    const mrpRupees = Number.parseFloat((cols[2] || '0').trim()) || 0;
    const isDiscontinued = String(cols[3] || '').trim().toUpperCase() === 'TRUE';
    const manufacturer = (cols[4] || '').trim();
    const packSize = (cols[6] || '').trim();
    const { genericSalt, strength } = parseCompositionAndStrength(cols[7] || '', cols[8] || '');
    const nameLower = normalizeText(name);
    const brandStem = nameLower.split(' ')[0] || nameLower;

    const row: MedicineImportRow = {
      sourceCatalogueId: `in_med_${id}`,
      name,
      nameLower,
      brandStem,
      genericName: genericSalt,
      genericNameLower: normalizeText(genericSalt),
      strength,
      dosageForm: inferIndexedDosageForm(name, packSize),
      manufacturer,
      packSize,
      unitsPerPack: Math.max(1, parsePackUnits(packSize) || 1),
      mrpPaise: Math.max(0, Math.round(mrpRupees * 100)),
      isDiscontinued,
    };

    totalParsed++;
    if (isDiscontinued) discontinuedCount++;
    batch.push(row);

    if (batch.length >= BATCH_SIZE) {
      if (pool) await flushBatch(pool, batch, importBatchId);
      batch = [];
      if (totalParsed % 25_000 === 0) {
        console.log(`[import-medicines] Processed ${totalParsed.toLocaleString()} rows...`);
      }
    }
  }

  if (pool && batch.length > 0) {
    await flushBatch(pool, batch, importBatchId);
  }

  if (pool) {
    const { rows } = await pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM medicines`);
    console.log(
      JSON.stringify(
        {
          mode: 'live',
          csvRowsParsed: totalParsed,
          discontinuedInCsv: discontinuedCount,
          postgresMedicinesCount: rows[0]?.total ?? 0,
        },
        null,
        2
      )
    );
    await pool.end();
  } else {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          csvRowsParsed: totalParsed,
          discontinuedInCsv: discontinuedCount,
          activeInCsv: totalParsed - discontinuedCount,
        },
        null,
        2
      )
    );
  }
}

main().catch((err) => {
  console.error('[import-medicines] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
