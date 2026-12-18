/**
 * Where Gemini is served. Normally gemini.google.com, but some companies route
 * it through their own address (a proxy such as gemini.google.com.<proxy>, or
 * a gateway with a path prefix). GEMINI_CODE_URL points everything there.
 */
export const DEFAULT_GEMINI_URL = "https://gemini.google.com";

/** The base address from what the user typed: a host, an origin, or a full /app link. */
export function normalizeGeminiUrl(input: string | undefined): string {
  const raw = (input ?? "").trim();
  if (!raw) return DEFAULT_GEMINI_URL;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`GEMINI_CODE_URL isn't a valid address: ${raw}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`GEMINI_CODE_URL must be an http(s) address: ${raw}`);
  }
  const prefix = url.pathname.replace(/\/+$/, "").replace(/\/(app|gems\/view|gem\/[^/]+)(\/.*)?$/, "");
  return url.origin + prefix;
}

export interface GeminiUrls {
  base: string;
  app: string;
  gems: string;
  gem(id: string): string;
  /** Whether a tab is on Gemini, at the configured address or the default one. */
  isGemini(pageUrl: string): boolean;
}

export function geminiUrls(input = process.env.GEMINI_CODE_URL): GeminiUrls {
  const base = normalizeGeminiUrl(input);
  const hosts = new Set([new URL(base).host, new URL(DEFAULT_GEMINI_URL).host]);
  return {
    base,
    app: `${base}/app`,
    gems: `${base}/gems/view`,
    gem: (id) => `${base}/gem/${id}`,
    isGemini(pageUrl) {
      try {
        return hosts.has(new URL(pageUrl).host);
      } catch {
        return false;
      }
    },
  };
}
