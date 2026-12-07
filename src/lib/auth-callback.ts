/** Convert a same-origin callback to a path safe for both HTTP and client navigation. */
export function safeAuthCallback(value: unknown, fallback = "/", origin?: string): string {
  // URL parsers normalize control characters and backslashes in path inputs.
  if (typeof value !== "string" || /[\\\u0000-\u0020\u007f]/.test(value)) return fallback;
  if (value.startsWith("//") || (!value.startsWith("/") && !origin)) return fallback;
  try {
    const base = new URL(origin ?? "https://callback.invalid");
    const url = new URL(value, base);
    if (url.origin !== base.origin || url.username || url.password || url.pathname.startsWith("//")) return fallback;
    if (["/auth/complete-signin", "/auth/two-factor"].includes(url.pathname.replace(/\/+$/, ""))) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

export function signInCompletionUrl(callbackUrl: string): string {
  return `/auth/complete-signin?callbackUrl=${encodeURIComponent(safeAuthCallback(callbackUrl))}`;
}
