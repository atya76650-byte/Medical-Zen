/**
 * Vercel Node.js Function entry point for all `/api/v1/*` routes.
 * Single catch-all function keeps deployment within Vercel Hobby limits and shares warm Neon pools.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApiV1Request } from '../_lib/router.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleApiV1Request(req, res);
}
