import { PreconditionError } from '../errors.js';
import { isLoopbackHostname } from './loopback.js';

export const apiBaseUrl = (): string => {
  const raw =
    process.env.BROWSERLESS_API_URL?.trim() || 'https://api.browserless.io';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
};

export const isTrustedBrowserlessBase = (base: string): boolean => {
  try {
    const { protocol, hostname } = new URL(base);
    if (protocol !== 'http:' && protocol !== 'https:') return false;
    return (
      isLoopbackHostname(hostname) ||
      (protocol === 'https:' &&
        (hostname === 'browserless.io' || hostname.endsWith('.browserless.io')))
    );
  } catch {
    return false;
  }
};

export const isSignInBase = (base: string): boolean => {
  if (!isTrustedBrowserlessBase(base)) return false;
  const url = new URL(base);
  return !url.username && !url.password && !/[?#]/.test(base);
};

export const MCP_URL_ENV = 'BROWSERLESS_MCP_URL';
export const DEFAULT_MCP_URL = 'https://mcp.browserless.io';

export const mcpBaseUrl = (): string => {
  const base = (process.env[MCP_URL_ENV]?.trim() || DEFAULT_MCP_URL).replace(
    /\/+$/,
    '',
  );
  if (!isSignInBase(base)) {
    throw new PreconditionError(
      'BROWSERLESS_MCP_URL must be https://*.browserless.io or a localhost address.',
      'untrusted-mcp-url',
    );
  }
  return base;
};

export const mcpServerUrl = (): string =>
  `${mcpBaseUrl()}/mcp?mcpSource=cli-init`;
