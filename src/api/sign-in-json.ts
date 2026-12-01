import { ApiError, type ApiErrorCode } from '../errors.js';

export const signInJson = async <T>(
  url: URL | string,
  init: RequestInit,
  timeoutMs: number,
  message: string,
  code: ApiErrorCode,
): Promise<T> => {
  let status = 0;
  try {
    const response = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error();
    }
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let text = '';
    for await (const part of response.body) {
      bytes += part.byteLength;
      if (bytes > 64 * 1024) throw new Error();
      text += decoder.decode(part, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as T;
  } catch {
    throw new ApiError(message, status, undefined, code);
  }
};
