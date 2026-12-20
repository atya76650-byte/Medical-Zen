export interface DemoEnvLike {
  DEV?: boolean;
  PROD?: boolean;
  VITE_ENABLE_DEMO_MODE?: string | boolean;
}

export const DEMO_ACTIVE_KEY = 'mz_demo_active';

function getDefaultEnv(): DemoEnvLike {
  return ((import.meta as unknown as { env?: DemoEnvLike }).env) || {};
}

export function isDemoModeAllowed(env: DemoEnvLike = getDefaultEnv()): boolean {
  if (env.PROD === true) return false;
  return env.DEV === true && String(env.VITE_ENABLE_DEMO_MODE) === 'true';
}

export function isDemoQueryParamPresent(search?: string): boolean {
  const raw =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined'
      ? window.location.search
      : '';
  if (!raw) return false;
  const params = new URLSearchParams(raw);
  return params.get('demo') === '1' || params.get('demo') === 'true';
}

export function isDemoModeActive(
  env: DemoEnvLike = getDefaultEnv(),
  search?: string,
  storageFlag?: string | null
): boolean {
  if (!isDemoModeAllowed(env)) {
    return false;
  }
  if (isDemoQueryParamPresent(search)) {
    return true;
  }
  const flag =
    storageFlag !== undefined
      ? storageFlag
      : typeof window !== 'undefined'
      ? window.sessionStorage.getItem(DEMO_ACTIVE_KEY)
      : null;
  return flag === '1';
}

export function setDemoModeSessionFlag(active: boolean) {
  if (typeof window === 'undefined') return;
  if (active && isDemoModeAllowed()) {
    window.sessionStorage.setItem(DEMO_ACTIVE_KEY, '1');
  } else {
    window.sessionStorage.removeItem(DEMO_ACTIVE_KEY);
  }
}
