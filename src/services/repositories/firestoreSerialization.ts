export function serializeTimestampValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof (value as { toDate?: () => Date })?.toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    const sec = (value as { seconds: number }).seconds;
    const ns =
      'nanoseconds' in value && typeof (value as { nanoseconds?: unknown }).nanoseconds === 'number'
        ? (value as { nanoseconds: number }).nanoseconds
        : 0;
    return new Date(sec * 1000 + Math.floor(ns / 1_000_000)).toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeTimestampValue(item));
  }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeTimestampValue(v);
    }
    return out;
  }
  return value;
}

export function normalizeDocData<T extends Record<string, unknown>>(
  docId: string,
  rawData: Record<string, unknown>,
  idField?: keyof T
): T {
  const serialized = serializeTimestampValue(rawData) as Record<string, unknown>;
  if (idField && !serialized[idField as string]) {
    serialized[idField as string] = docId;
  }
  return serialized as T;
}
