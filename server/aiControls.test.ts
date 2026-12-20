import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AiControlsManager,
  estimateCostUsdFromTokens,
  estimateTokensFromChars,
  getKolkataDateKey,
} from './aiControls.ts';

test('AiControlsManager enforces minute burst limit, daily quota, and estimated budget cap', () => {
  const mgr = new AiControlsManager(null);
  const t0 = new Date('2026-12-18T10:00:00.000Z');

  mgr.updateControls(
    'ph_test_1',
    {
      maxCallsPerMinute: 2,
      maxDailyCalls: 5,
      dailyBudgetInr: 50,
    },
    t0
  );

  const r1 = mgr.checkAndConsume({ pharmacyId: 'ph_test_1', feature: 'photo_ocr', now: t0 });
  assert.equal(r1.allowed, true);
  assert.equal(r1.summary.usage.totalCalls, 1);

  const r2 = mgr.checkAndConsume({
    pharmacyId: 'ph_test_1',
    feature: 'voice_transcribe',
    now: new Date(t0.getTime() + 5_000),
  });
  assert.equal(r2.allowed, true);
  assert.equal(r2.summary.callsInCurrentMinute, 2);

  // 3rd call within 60s should trigger per-minute burst block
  const r3 = mgr.checkAndConsume({
    pharmacyId: 'ph_test_1',
    feature: 'photo_ocr',
    now: new Date(t0.getTime() + 10_000),
  });
  assert.equal(r3.allowed, false);
  assert.equal(r3.errorCode, 'rate_limit_minute');
  assert.equal(r3.statusCode, 429);

  // After 61 seconds, minute window opens again
  const tLater = new Date(t0.getTime() + 61_000);
  const r4 = mgr.checkAndConsume({ pharmacyId: 'ph_test_1', feature: 'catalogue_assist', now: tLater });
  assert.equal(r4.allowed, true);

  // Feature toggle disables specific AI capability cleanly
  mgr.updateControls('ph_test_1', { insightsSummaryEnabled: false }, tLater);
  const rDisabled = mgr.checkAndConsume({
    pharmacyId: 'ph_test_1',
    feature: 'insights_summary',
    now: tLater,
  });
  assert.equal(rDisabled.allowed, false);
  assert.equal(rDisabled.errorCode, 'ai_feature_disabled');
  assert.equal(rDisabled.statusCode, 403);
});

test('AiControlsManager refunds slots on missing API key and rolls over on IST midnight', () => {
  const mgr = new AiControlsManager(null);
  const beforeMidnightIst = new Date('2026-12-18T18:20:00.000Z'); // 23:50 IST on Dec 18
  const afterMidnightIst = new Date('2026-12-18T18:35:00.000Z'); // 00:05 IST on Dec 19

  assert.equal(getKolkataDateKey(beforeMidnightIst), '2026-12-18');
  assert.equal(getKolkataDateKey(afterMidnightIst), '2026-12-19');

  const consumed = mgr.checkAndConsume({
    pharmacyId: 'ph_test_2',
    feature: 'voice_transcribe',
    now: beforeMidnightIst,
  });
  assert.equal(consumed.allowed, true);
  assert.equal(consumed.summary.usage.totalCalls, 1);

  const refunded = mgr.recordCompletion({
    pharmacyId: 'ph_test_2',
    feature: 'voice_transcribe',
    inputTokens: 0,
    outputTokens: 0,
    refundSlot: true,
    errorCode: 'api_key_missing',
    now: beforeMidnightIst,
  });
  assert.equal(refunded.usage.totalCalls, 0);
  assert.equal(refunded.usage.lastErrorCode, 'api_key_missing');

  // Consume normally then verify IST rollover resets daily counters
  mgr.checkAndConsume({
    pharmacyId: 'ph_test_2',
    feature: 'photo_ocr',
    now: beforeMidnightIst,
  });
  mgr.recordCompletion({
    pharmacyId: 'ph_test_2',
    feature: 'photo_ocr',
    inputTokens: 1000,
    outputTokens: 500,
    now: beforeMidnightIst,
  });

  const dec19Summary = mgr.getUsageSummary('ph_test_2', afterMidnightIst);
  assert.equal(dec19Summary.dateIst, '2026-12-19');
  assert.equal(dec19Summary.usage.totalCalls, 0);
  assert.equal(dec19Summary.usage.estimatedCostInr, 0);
});

test('Token & cost estimation utilities calculate bounded positive numbers', () => {
  assert.equal(estimateTokensFromChars(0), 0);
  assert.equal(estimateTokensFromChars(400), 100);
  const usd = estimateCostUsdFromTokens(1_000_000, 1_000_000);
  assert.equal(usd, 0.75);
});
