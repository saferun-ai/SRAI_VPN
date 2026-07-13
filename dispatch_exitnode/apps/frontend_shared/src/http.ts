import { firstConfiguredUrl, getRuntimeConfig } from './runtime-config';

const runtimeConfig = getRuntimeConfig();
const CONTROL_API_BASE_URL =
  firstConfiguredUrl(
    runtimeConfig.dispatchControlUrl,
    runtimeConfig.dispatchApiUrl,
    import.meta.env.VITE_DISPATCH_CONTROL_URL,
    import.meta.env.VITE_DISPATCH_API_URL,
  ) ?? '';

export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${CONTROL_API_BASE_URL}${path}`, {
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const text = await response.text();
  let data = {} as T & { error?: string };
  if (text) {
    try {
      data = JSON.parse(text) as T & { error?: string };
    } catch {
      throw new Error(`invalid JSON response from ${path}`);
    }
  }

  if (!response.ok) {
    throw new Error(data.error ?? `request failed: ${response.status}`);
  }

  return data as T;
}

export function getControlApiBaseUrl(): string {
  return CONTROL_API_BASE_URL;
}
