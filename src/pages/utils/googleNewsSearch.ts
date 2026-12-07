export function buildGoogleNewsSearchUrl(title: unknown): string | undefined {
  const originalTitle = String(title ?? '').trim();
  if (!originalTitle) return undefined;

  const query = `${originalTitle} 'www\\.straitstimes.com'`;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}
