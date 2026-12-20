import http from 'http';
import fs from 'node:fs';
import path from 'path';
import express from 'express';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import {
  getDefaultDatasetPath,
  medicineReferenceIndex,
} from './server/medicineIndex.ts';
import { AiControlPatchSchema, aiControlsManager } from './server/aiControls.ts';
import {
  runAiBusinessInsights,
  runCatalogueAssist,
  runPhotoOcrExtraction,
  runVoiceSearchTranscription,
} from './server/aiService.ts';

import {
  type AuthenticatedRequest,
  BoundedTtlCache,
  createCorsMiddleware,
  createRateLimiter,
  createServerAuth,
  parseAllowedOrigins,
  securityHeadersMiddleware,
} from './server/auth.ts';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const serverAuth = createServerAuth();
const allowedOrigins = parseAllowedOrigins();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeadersMiddleware);
app.use(createCorsMiddleware(allowedOrigins));

// Tight default JSON body limit; media endpoints opt into larger limits individually
const defaultJsonParser = express.json({ limit: '256kb' });
const photoJsonParser = express.json({ limit: '10mb' });
const audioJsonParser = express.json({ limit: '6mb' });

const barcodeRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });
const aiRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 20 });
const controlsRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 20 });
const catalogRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

// Shared Gemini client utility with mandatory User-Agent telemetry header
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// In-Memory Barcode Cache & Daily AI Quota Tracker
interface CacheEntry {
  source: string;
  payload?: any;
  notFound: boolean;
  fetchedAt: number;
}
const BARCODE_HIT_TTL_MS = 30 * 86400000;
const BARCODE_MISS_TTL_MS = 10 * 60 * 1000;
const barcodeCache = new BoundedTtlCache<CacheEntry>(2000, BARCODE_HIT_TTL_MS);

async function lookupExternalSources(cleanBarcode: string) {
  const cached = barcodeCache.get(cleanBarcode);
  const now = Date.now();
  if (cached) {
    if (cached.notFound) return { found: false, notFound: true };
    return { found: true, ...cached.payload };
  }

  const fetchJsonWithTimeout = async (url: string, headers: Record<string, string>, ms = 3500) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), ms);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  };

  // Run Sources 1-5 in parallel (max ~3.5s instead of ~20s sequential)
  const ndcVariants = new Set<string>([cleanBarcode]);
  const digitsOnly = cleanBarcode.replace(/\D/g, '');
  if (digitsOnly.length === 10) {
    ndcVariants.add(`${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4, 8)}-${digitsOnly.slice(8)}`);
    ndcVariants.add(`${digitsOnly.slice(0, 5)}-${digitsOnly.slice(5, 8)}-${digitsOnly.slice(8)}`);
    ndcVariants.add(`${digitsOnly.slice(0, 5)}-${digitsOnly.slice(5, 9)}-${digitsOnly.slice(9)}`);
  } else if (digitsOnly.length === 11) {
    ndcVariants.add(`${digitsOnly.slice(0, 5)}-${digitsOnly.slice(5, 9)}-${digitsOnly.slice(9)}`);
  } else if (digitsOnly.length === 12 || digitsOnly.length === 13) {
    const inner10 = digitsOnly.length === 12 ? digitsOnly.slice(1, 11) : digitsOnly.slice(2, 12);
    ndcVariants.add(`${inner10.slice(0, 4)}-${inner10.slice(4, 8)}-${inner10.slice(8)}`);
    ndcVariants.add(`${inner10.slice(0, 5)}-${inner10.slice(5, 8)}-${inner10.slice(8)}`);
    ndcVariants.add(`${inner10.slice(0, 5)}-${inner10.slice(5, 9)}-${inner10.slice(9)}`);
  }
  const ndcSearchExpr = Array.from(ndcVariants)
    .map((v) => `packaging.package_ndc:"${v}"+product_ndc:"${v}"`)
    .join('+');

  const uaHeader = { 'User-Agent': 'MedicalZen/1.0 (https://medicalzen.in)' };
  const [fdaData, opfData, obfData, offData, upcData] = await Promise.all([
    digitsOnly.length >= 10
      ? fetchJsonWithTimeout(
          `https://api.fda.gov/drug/ndc.json?search=${encodeURIComponent(ndcSearchExpr).replace(/%2B/g, '+')}&limit=1`,
          {},
          3500
        )
      : Promise.resolve(null),
    fetchJsonWithTimeout(
      `https://world.openproductsfacts.org/api/v2/product/${encodeURIComponent(cleanBarcode)}.json`,
      uaHeader,
      3500
    ),
    fetchJsonWithTimeout(
      `https://world.openbeautyfacts.org/api/v2/product/${encodeURIComponent(cleanBarcode)}.json`,
      uaHeader,
      3500
    ),
    fetchJsonWithTimeout(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(cleanBarcode)}.json`,
      uaHeader,
      3500
    ),
    fetchJsonWithTimeout(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(cleanBarcode)}`,
      { 'User-Agent': 'MedicalZen/1.0', Accept: 'application/json' },
      3500
    ),
  ]);

  const fdaHit = fdaData?.results?.[0];
  if (fdaHit) {
    const activeIngs = Array.isArray(fdaHit.active_ingredients)
      ? fdaHit.active_ingredients.map((i: any) => `${i.name}${i.strength ? ` (${i.strength})` : ''}`).join(', ')
      : null;
    const firstStrength = fdaHit.active_ingredients?.[0]?.strength || null;
    const pkgDesc = fdaHit.packaging?.[0]?.description || null;
    const payload = {
      source: 'openfda_ndc',
      brandName: fdaHit.brand_name || fdaHit.nonproprietary_name || null,
      name: fdaHit.brand_name || null,
      genericSalt: fdaHit.generic_name || activeIngs || null,
      strength: firstStrength,
      dosageForm: fdaHit.dosage_form ? String(fdaHit.dosage_form).toLowerCase() : null,
      manufacturer: fdaHit.labeler_name || null,
      brand: fdaHit.labeler_name || null,
      packSize: pkgDesc,
      quantity: pkgDesc,
      category: fdaHit.pharm_class?.[0] || fdaHit.product_type || null,
      imageUrl: null,
      attribution: 'Data from openFDA Drug NDC Directory',
    };
    barcodeCache.set(cleanBarcode, { source: 'openfda_ndc', payload, notFound: false, fetchedAt: now });
    return { found: true, ...payload };
  }

  if (opfData?.status === 1 && opfData.product && (opfData.product.product_name || opfData.product.generic_name)) {
    const payload = {
      source: 'open_products_facts',
      brandName: opfData.product.product_name || opfData.product.generic_name || null,
      name: opfData.product.product_name || null,
      genericSalt: opfData.product.generic_name || opfData.product.ingredients_text || null,
      strength: null,
      dosageForm: null,
      manufacturer: opfData.product.brands || null,
      brand: opfData.product.brands || null,
      packSize: opfData.product.quantity || null,
      quantity: opfData.product.quantity || null,
      category: opfData.product.categories_tags?.[0]?.replace(/^en:/, '') || null,
      imageUrl: opfData.product.image_url || null,
      attribution: 'Data from Open Products Facts (ODbL)',
    };
    barcodeCache.set(cleanBarcode, { source: 'open_products_facts', payload, notFound: false, fetchedAt: now });
    return { found: true, ...payload };
  }

  if (obfData?.status === 1 && obfData.product?.product_name) {
    const payload = {
      source: 'open_beauty_facts',
      brandName: obfData.product.product_name || null,
      name: obfData.product.product_name || null,
      genericSalt: obfData.product.generic_name || obfData.product.ingredients_text || null,
      strength: null,
      dosageForm: null,
      manufacturer: obfData.product.brands || null,
      brand: obfData.product.brands || null,
      packSize: obfData.product.quantity || null,
      quantity: obfData.product.quantity || null,
      category: 'Topical / Personal Care',
      imageUrl: obfData.product.image_url || null,
      attribution: 'Data from Open Beauty Facts (ODbL)',
    };
    barcodeCache.set(cleanBarcode, { source: 'open_beauty_facts', payload, notFound: false, fetchedAt: now });
    return { found: true, ...payload };
  }

  if (offData?.status === 1 && offData.product?.product_name) {
    const payload = {
      source: 'open_food_facts',
      brandName: offData.product.product_name || null,
      name: offData.product.product_name || null,
      genericSalt: offData.product.generic_name || null,
      strength: null,
      dosageForm: null,
      manufacturer: offData.product.brands || null,
      brand: offData.product.brands || null,
      packSize: offData.product.quantity || null,
      quantity: offData.product.quantity || null,
      category: null,
      imageUrl: offData.product.image_url || null,
      attribution: 'Data from Open Food Facts (ODbL)',
    };
    barcodeCache.set(cleanBarcode, { source: 'open_food_facts', payload, notFound: false, fetchedAt: now });
    return { found: true, ...payload };
  }

  const upcItem = upcData?.items?.[0];
  if (upcItem?.title) {
    const payload = {
      source: 'upcitemdb',
      brandName: upcItem.title || null,
      name: upcItem.title || null,
      genericSalt: null,
      strength: null,
      dosageForm: null,
      manufacturer: upcItem.brand || null,
      brand: upcItem.brand || null,
      packSize: upcItem.size || null,
      quantity: upcItem.size || null,
      category: upcItem.category || null,
      imageUrl: upcItem.images?.[0] || null,
      attribution: 'Data from UPCitemdb',
    };
    barcodeCache.set(cleanBarcode, { source: 'upcitemdb', payload, notFound: false, fetchedAt: now });
    return { found: true, ...payload };
  }

  // 6. Gemini Google Search Grounding (resolves Indian 890... EAN-13 & retail pharma barcodes from web listings)
  if (process.env.GEMINI_API_KEY) {
    try {
      await medicineReferenceIndex.loadFromGzipCsv(getDefaultDatasetPath());
      const ai = getGeminiClient();
      const prompt =
        `Search the web for exact retail barcode / EAN-13 / GTIN / UPC "${cleanBarcode}". ` +
        `Check if this exact barcode number corresponds to a real medicine, tablet, capsule, syrup, injection, medical product, or OTC health product (especially in India). ` +
        `Only set "found": true if search results clearly link this exact barcode "${cleanBarcode}" to a specific product name. Never guess or invent a product.\n\n` +
        `Respond with ONLY a single JSON object (no markdown):\n` +
        `{"found": boolean, "brandName": string|null, "genericSalt": string|null, "strength": string|null, "dosageForm": "tablet"|"capsule"|"syrup"|"injection"|"cream"|"drops"|"other"|null, "manufacturer": string|null, "packSize": string|null, "mrp": number|null}`;

      const searchRes = await Promise.race([
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
          },
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Search timeout')), 8000)),
      ]);

      const rawText = (searchRes.text ?? '').trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed?.found === true && typeof parsed?.brandName === 'string' && parsed.brandName.trim()) {
          const refMatch = medicineReferenceIndex.matchBrand(parsed.brandName);
          const rec = refMatch?.record;
          const chunks = searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks;
          const firstSource = chunks?.find((c: any) => c?.web?.title || c?.web?.uri)?.web;
          const payload = {
            source: 'google_search_barcode',
            brandName: rec?.brandName || parsed.brandName.trim(),
            name: rec?.brandName || parsed.brandName.trim(),
            genericSalt: parsed.genericSalt || rec?.genericSalt || null,
            strength: parsed.strength || rec?.strength || null,
            dosageForm: parsed.dosageForm || rec?.dosageForm || null,
            manufacturer: parsed.manufacturer || rec?.manufacturer || null,
            brand: parsed.manufacturer || rec?.manufacturer || null,
            packSize: parsed.packSize || rec?.packSize || null,
            quantity: parsed.packSize || rec?.packSize || null,
            mrp: typeof parsed.mrp === 'number' && parsed.mrp > 0 ? parsed.mrp : rec?.mrp || null,
            category: rec?.category || 'Web Barcode Match',
            imageUrl: null,
            attribution: firstSource?.title
              ? `Google Search (${firstSource.title})`
              : 'Matched via Google Search',
          };
          barcodeCache.set(cleanBarcode, {
            source: 'google_search_barcode',
            payload,
            notFound: false,
            fetchedAt: now,
          });
          return { found: true, ...payload };
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  barcodeCache.set(
    cleanBarcode,
    {
      source: 'none',
      notFound: true,
      fetchedAt: now,
    },
    BARCODE_MISS_TTL_MS
  );
  return { found: false, notFound: true };
}

// 1. Lookup Barcode Proxy Endpoint (authenticated + rate limited)
app.post(
  '/api/lookupExternalBarcode',
  defaultJsonParser,
  serverAuth.requireAuth,
  barcodeRateLimiter,
  async (req, res) => {
    try {
      const { barcode } = req.body || {};
      if (!barcode || typeof barcode !== 'string') {
        return res.status(400).json({ error: 'invalid-argument', message: 'Barcode is required' });
      }
      const cleanBarcode = barcode.replace(/\s+/g, '').trim();
      if (!/^[0-9A-Za-z-]{4,32}$/.test(cleanBarcode)) {
        return res.status(400).json({ error: 'invalid-argument', message: 'Invalid barcode format' });
      }
      const result = await lookupExternalSources(cleanBarcode);
      return res.json(result);
    } catch (err) {
      console.error('External barcode lookup error:', err);
      return res.status(500).json({ error: 'internal', message: 'External lookup failed' });
    }
  }
);

// Keep backwards-compatible /api/lookupBarcode route (authenticated + rate limited)
app.post(
  '/api/lookupBarcode',
  defaultJsonParser,
  serverAuth.requireAuth,
  barcodeRateLimiter,
  async (req, res) => {
    try {
      const { barcode } = req.body || {};
      if (!barcode || typeof barcode !== 'string') {
        return res.status(400).json({ error: 'invalid-argument', message: 'Barcode is required' });
      }
      const cleanBarcode = barcode.replace(/[\s-]/g, '').trim();
      if (!/^[0-9A-Za-z-]{4,32}$/.test(cleanBarcode)) {
        return res.status(400).json({ error: 'invalid-argument', message: 'Invalid barcode format' });
      }
      const result = await lookupExternalSources(cleanBarcode);
      return res.json(result);
    } catch (err) {
      console.error('Barcode lookup error:', err);
      return res.status(500).json({ error: 'internal', message: 'Lookup failed' });
    }
  }
);

// 2. Identify From Photo Endpoint (verified pharmacy member + rate limited)
app.post(
  '/api/identifyFromPhoto',
  photoJsonParser,
  serverAuth.requireAuth,
  aiRateLimiter,
  serverAuth.requirePharmacyRole(['owner', 'pharmacist', 'cashier']),
  async (req: AuthenticatedRequest, res) => {
    const result = await runPhotoOcrExtraction({
      ...req.body,
      pharmacyId: req.pharmacyMembership!.pharmacyId,
    });
    return res.status(result.status).json(result.body);
  }
);

// 2b. AI Catalogue Enrichment & Missing-Fields Assist
app.post(
  '/api/ai/catalogue-assist',
  defaultJsonParser,
  serverAuth.requireAuth,
  aiRateLimiter,
  serverAuth.requirePharmacyRole(['owner', 'pharmacist', 'cashier']),
  async (req: AuthenticatedRequest, res) => {
    const result = await runCatalogueAssist({
      ...req.body,
      pharmacyId: req.pharmacyMembership!.pharmacyId,
    });
    return res.status(result.status).json(result.body);
  }
);

// 2c. Bilingual Hindi/English Voice Search Transcription (gemini-3.5-transcribe)
app.post(
  '/api/ai/transcribe-search',
  audioJsonParser,
  serverAuth.requireAuth,
  aiRateLimiter,
  serverAuth.requirePharmacyRole(['owner', 'pharmacist', 'cashier']),
  async (req: AuthenticatedRequest, res) => {
    const result = await runVoiceSearchTranscription({
      ...req.body,
      pharmacyId: req.pharmacyMembership!.pharmacyId,
    });
    return res.status(result.status).json(result.body);
  }
);

// 2d. Plain-Language Business Operational Insights Summary (owner or pharmacist)
app.post(
  '/api/ai/insights',
  defaultJsonParser,
  serverAuth.requireAuth,
  aiRateLimiter,
  serverAuth.requirePharmacyRole(['owner', 'pharmacist']),
  async (req: AuthenticatedRequest, res) => {
    const result = await runAiBusinessInsights({
      ...req.body,
      pharmacyId: req.pharmacyMembership!.pharmacyId,
    });
    return res.status(result.status).json(result.body);
  }
);

// 2e. AI Usage Metrics & Owner Policy Controls (strictly RBAC-protected)
app.get(
  '/api/ai/usage',
  serverAuth.requireAuth,
  controlsRateLimiter,
  serverAuth.requirePharmacyRole(['owner', 'pharmacist'], (req) => req.query?.pharmacyId),
  (req: AuthenticatedRequest, res) => {
    return res.json(aiControlsManager.getUsageSummary(req.pharmacyMembership!.pharmacyId));
  }
);

app.post(
  '/api/ai/controls',
  defaultJsonParser,
  serverAuth.requireAuth,
  controlsRateLimiter,
  serverAuth.requirePharmacyRole(['owner']),
  (req: AuthenticatedRequest, res) => {
    const { pharmacyId: _ignoredPharmacyId, ...patch } = req.body || {};
    const parsedPatch = AiControlPatchSchema.safeParse(patch);
    if (!parsedPatch.success) {
      return res.status(400).json({
        error: 'invalid-argument',
        message: 'Invalid AI quota or feature toggle values.',
      });
    }
    const updated = aiControlsManager.updateControls(
      req.pharmacyMembership!.pharmacyId,
      parsedPatch.data
    );
    return res.json(updated);
  }
);

// 3. 2.5 Lakh+ Indian Medicines Reference Index APIs (authenticated + rate limited)
app.get(
  '/api/catalog/stats',
  serverAuth.requireAuth,
  catalogRateLimiter,
  async (_req, res) => {
    try {
      await medicineReferenceIndex.loadFromGzipCsv(getDefaultDatasetPath());
      return res.json(medicineReferenceIndex.getStats());
    } catch (err) {
      console.error('Catalog stats error:', err);
      return res.status(500).json({ error: 'stats_failed', message: 'Could not load catalogue stats.' });
    }
  }
);

app.get(
  '/api/catalog/search',
  serverAuth.requireAuth,
  catalogRateLimiter,
  async (req, res) => {
    try {
      await medicineReferenceIndex.loadFromGzipCsv(getDefaultDatasetPath());
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : '';
      const rawLimit = Number(req.query.limit || 20);
      const maxResults = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.round(rawLimit))) : 20;
      const ranked = medicineReferenceIndex.searchRanked(q, { limit: maxResults });
      const results = ranked.candidates.map((c) => ({
        ...c.record,
        score: c.score,
        matchConfidence: c.confidence,
        warnings: c.warnings,
      }));
      return res.json({
        totalIndexed: medicineReferenceIndex.getStats().totalCount,
        confidence: ranked.confidence,
        requiresConfirmation: ranked.requiresConfirmation,
        warnings: ranked.warnings,
        results,
      });
    } catch (err) {
      console.error('Catalog search error:', err);
      return res.status(500).json({ error: 'search_failed', message: 'Catalogue search failed.' });
    }
  }
);

app.post(
  '/api/catalog/matchBrand',
  defaultJsonParser,
  serverAuth.requireAuth,
  catalogRateLimiter,
  async (req, res) => {
    try {
      await medicineReferenceIndex.loadFromGzipCsv(getDefaultDatasetPath());
      const { brandName, strength, dosageForm, manufacturer } = req.body || {};
      const totalIndexed = medicineReferenceIndex.getStats().totalCount;
      if (!brandName || typeof brandName !== 'string') {
        return res.json({
          matched: false,
          confidence: 'none',
          requiresConfirmation: true,
          warnings: ['Brand name is required'],
          candidates: [],
          totalIndexed,
        });
      }
      const hit = medicineReferenceIndex.matchBrand(brandName.slice(0, 180), {
        expectedStrength: typeof strength === 'string' ? strength.slice(0, 80) : null,
        expectedDosageForm: typeof dosageForm === 'string' ? dosageForm.slice(0, 40) : null,
        expectedManufacturer: typeof manufacturer === 'string' ? manufacturer.slice(0, 160) : null,
      });
      if (!hit) {
        return res.json({
          matched: false,
          confidence: 'none',
          requiresConfirmation: true,
          warnings: ['No reliable match found in Indian medicine index'],
          candidates: [],
          totalIndexed,
        });
      }
      return res.json({
        matched: true,
        score: hit.score,
        confidence: hit.confidence,
        requiresConfirmation: hit.requiresConfirmation,
        warnings: hit.warnings,
        totalIndexed,
        record: hit.record,
        candidates: hit.candidates.map((c) => ({
          ...c.record,
          score: c.score,
          matchConfidence: c.confidence,
          warnings: c.warnings,
        })),
      });
    } catch (err) {
      console.error('Catalog matchBrand error:', err);
      return res.status(500).json({ error: 'match_failed', message: 'Brand matching failed.' });
    }
  }
);

// Explicit JSON 404 for unknown API endpoints
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'not-found', message: 'API endpoint not found.' });
});

// Static SPA serving in production; Vite Middleware mounting in development
async function startServer() {
  const server = http.createServer(app);

  const distDir = path.resolve(process.cwd(), 'dist');
  const runningSourceTs =
    typeof process.argv[1] === 'string' && process.argv[1].endsWith('server.ts');
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (!runningSourceTs && fs.existsSync(path.join(distDir, 'index.html')));

  if (isProduction) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    // Ensure /@vite/client never opens a WebSocket in HMR-disabled preview environments
    app.get('/@vite/client', async (req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (result && result.code) {
          const patched = result.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled */'
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;'
            )
            .replace(
              'else throw new SendBeforeConnectError("invoke was called before connect");',
              'else return;'
            );
          res.type('application/javascript').send(patched);
          return;
        }
      } catch {
        // Fallback to standard middleware
      }
      next();
    });

    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Medical Zen server running at http://0.0.0.0:${PORT}`);
    medicineReferenceIndex
      .loadFromGzipCsv(getDefaultDatasetPath())
      .then(() => {
        const stats = medicineReferenceIndex.getStats();
        console.log(`Loaded ${stats.totalCount.toLocaleString()} Indian medicines into reference index.`);
      })
      .catch((err) => {
        console.error('Failed to preload 250k medicine index:', err);
      });
  });
}

startServer();
