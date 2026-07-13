export type RuntimeConfig = {
  dispatchControlUrl?: string;
  dispatchApiUrl?: string;
  adminFrontendUrl?: string;
  userFrontendUrl?: string;
};

declare global {
  interface Window {
    __SAFERUN_CONFIG__?: RuntimeConfig;
  }
}

export function getRuntimeConfig(): RuntimeConfig {
  return typeof window === "undefined" ? {} : window.__SAFERUN_CONFIG__ ?? {};
}

export function firstConfiguredUrl(...values: Array<string | undefined>): string | undefined {
  return values.map((value) => value?.trim()).find((value): value is string => Boolean(value));
}

