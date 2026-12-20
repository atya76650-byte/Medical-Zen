/**
 * Provider-agnostic transactional email delivery boundary for Medical Zen.
 *
 * Intentionally does NOT hardcode any email vendor or credentials.
 * Until an operator wires a verified email provider (e.g. via server-only env config
 * `EMAIL_WEBHOOK_URL` + `EMAIL_WEBHOOK_SECRET`), outbound calls return
 * `{ delivered: false, configured: false }` and never leak reset/verification tokens.
 */

export interface TransactionalEmailMessage {
  to: string;
  subject: string;
  kind: 'password_reset' | 'email_verification' | 'staff_invitation';
  actionUrl: string;
  expiresAtIso: string;
}

export interface EmailDeliveryResult {
  delivered: boolean;
  configured: boolean;
  reason?: string;
}

export interface EmailDeliveryProvider {
  readonly isConfigured: boolean;
  send(message: TransactionalEmailMessage): Promise<EmailDeliveryResult>;
}

export function isEmailDeliveryConfigured(env: Record<string, string | undefined> = process.env): boolean {
  const url = env.EMAIL_WEBHOOK_URL?.trim();
  return Boolean(url && /^https:\/\//i.test(url));
}

export function buildActionUrl(path: string, token: string, env: Record<string, string | undefined> = process.env): string {
  const rawBase =
    env.APP_URL?.trim() ||
    (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
    (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '');
  const base = rawBase.replace(/\/+$/, '');
  const safePath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${safePath}?token=${encodeURIComponent(token)}`;
}

/**
 * Default integration point: invokes an operator-configured HTTPS email relay webhook if set,
 * otherwise returns an honest `configured: false` result without inventing credentials.
 */
export function createEmailDeliveryProvider(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch
): EmailDeliveryProvider {
  const webhookUrl = env.EMAIL_WEBHOOK_URL?.trim() || '';
  const webhookSecret = env.EMAIL_WEBHOOK_SECRET?.trim() || '';
  const configured = Boolean(webhookUrl && /^https:\/\//i.test(webhookUrl));

  return {
    isConfigured: configured,
    async send(message: TransactionalEmailMessage): Promise<EmailDeliveryResult> {
      if (!configured) {
        return {
          delivered: false,
          configured: false,
          reason: 'No transactional email provider configured (set EMAIL_WEBHOOK_URL server-side).',
        };
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (webhookSecret) {
        headers.Authorization = `Bearer ${webhookSecret}`;
      }
      const res = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(message),
      });
      if (!res.ok) {
        return {
          delivered: false,
          configured: true,
          reason: `Email delivery endpoint returned HTTP ${res.status}.`,
        };
      }
      return { delivered: true, configured: true };
    },
  };
}
