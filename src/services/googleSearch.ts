const STRAITSTIMES_QUALIFIER = String.raw`'www\.straitstimes.com'`;

export function buildGoogleNewsSearchUrl(title: unknown): string | undefined {
  const originalTitle = String(title ?? '').trim();
  if (!originalTitle) return undefined;

  const query = originalTitle + ' ' + STRAITSTIMES_QUALIFIER;
  const params = new URLSearchParams({ q: query });
  return `https://www.google.com/search?${params.toString()}`;
}
