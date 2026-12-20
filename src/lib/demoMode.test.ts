import test from 'node:test';
import assert from 'node:assert/strict';
import { isDemoModeAllowed, isDemoQueryParamPresent, isDemoModeActive } from './demoMode.ts';

test('isDemoModeAllowed is always false in production builds even with flags enabled', () => {
  assert.equal(isDemoModeAllowed({ DEV: false, PROD: true, VITE_ENABLE_DEMO_MODE: 'true' }), false);
  assert.equal(isDemoModeAllowed({ DEV: true, PROD: true, VITE_ENABLE_DEMO_MODE: 'true' }), false);
  assert.equal(isDemoModeAllowed({ DEV: true, PROD: false, VITE_ENABLE_DEMO_MODE: 'false' }), false);
  assert.equal(isDemoModeAllowed({ DEV: true, PROD: false }), false);
  assert.equal(isDemoModeAllowed({ DEV: true, PROD: false, VITE_ENABLE_DEMO_MODE: 'true' }), true);
});

test('isDemoQueryParamPresent detects ?demo=1 or ?demo=true only', () => {
  assert.equal(isDemoQueryParamPresent('?demo=1'), true);
  assert.equal(isDemoQueryParamPresent('?foo=bar&demo=true'), true);
  assert.equal(isDemoQueryParamPresent('?demo=0'), false);
  assert.equal(isDemoQueryParamPresent(''), false);
});

test('isDemoModeActive cannot activate in PROD even when ?demo=1 and storageFlag=1 are set', () => {
  assert.equal(
    isDemoModeActive({ DEV: false, PROD: true, VITE_ENABLE_DEMO_MODE: 'true' }, '?demo=1', '1'),
    false
  );
  assert.equal(
    isDemoModeActive({ DEV: true, PROD: false, VITE_ENABLE_DEMO_MODE: 'true' }, '?demo=1', null),
    true
  );
  assert.equal(
    isDemoModeActive({ DEV: true, PROD: false, VITE_ENABLE_DEMO_MODE: 'true' }, '', '1'),
    true
  );
  assert.equal(
    isDemoModeActive({ DEV: true, PROD: false, VITE_ENABLE_DEMO_MODE: 'true' }, '', null),
    false
  );
});
