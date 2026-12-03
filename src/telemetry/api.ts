import { version } from '../version.js';
import {
  apiBaseUrl,
  isTrustedBrowserlessBase,
} from '../utils/browserless-hosts.js';

export interface CliEvent {
  event_type: string;
  time: number;
  event_properties: Record<string, unknown>;
}

const DEFAULT_TIMEOUT_MS = 2_000;

// Sent so the server can forward it to analytics as the event `platform`.
// Without it, undici's default `User-Agent: node` makes every CLI event's
// platform read `node` instead of identifying the client.
const USER_AGENT = `@browserless.io/cli/${version}`;

/**
 * POST analytics events to `POST {API_URL}/v2/cli/events`, authenticated with
 * the caller's Browserless token via the `Authorization` header.
 *
 * Strictly best-effort: never throws (resolves to a boolean) and is hard-
 * bounded by `timeoutMs` via an AbortController. This matters because the
 * top-level handler in `cli.ts` lets the event loop drain instead of calling
 * `process.exit()`, so a telemetry request left hanging would stall shutdown.
 * The response body is drained so the socket is released promptly.
 */
export const postCliEvents = async (
  events: CliEvent[],
  opts: { token: string; timeoutMs?: number; baseUrl?: string },
): Promise<boolean> => {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const base = opts.baseUrl ?? apiBaseUrl();
  if (!isTrustedBrowserlessBase(base)) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/v2/cli/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
        Authorization: `Bearer ${opts.token}`,
      },
      body: JSON.stringify({ events }),
      signal: controller.signal,
      // Same as apiFetch: a redirect would re-send the token (fetch keeps the
      // Authorization header on same-origin hops), so never follow one.
      redirect: 'error',
    });
    await res.text().catch(() => undefined);
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};
