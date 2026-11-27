/**
 * Download an API response safely via authenticated same-origin fetch() + Blob URL
 * instead of direct <a href="..."> navigation, which prevents proxy/cookie-check
 * HTML interstitials in embedded preview iframes.
 */
export async function downloadApiFile(
  url: string,
  filename: string,
  mimeType: string,
): Promise<void> {
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const text = await res.text();
  const ct = res.headers.get('content-type') || '';

  const trimmedLower = text.trimStart().slice(0, 512).toLowerCase();
  const looksLikeHtmlDoc =
    ct.toLowerCase().includes('text/html') ||
    trimmedLower.startsWith('<!doctype html') ||
    trimmedLower.startsWith('<html') ||
    text.includes('<title>Cookie check</title>') ||
    text.includes('<title>Starting Server');

  if (!res.ok || looksLikeHtmlDoc) {
    throw new Error(
      `Download returned HTML instead of ${filename} (HTTP ${res.status}). Reload the page if the preview session expired.`,
    );
  }

  const blob = new Blob([text], { type: mimeType });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
  }
}
