// Color values as "#RRGGBB" (pure functions, no DOM).

/** "1a2b3c", "#1A2B3C" or "#1A2B3CFF" (slicers add an alpha channel) → "#1A2B3C", else null. */
export function normalizeHex(text) {
  const match = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(String(text ?? '').trim());
  return match ? `#${match[1].toUpperCase()}` : null;
}

/**
 * How different two colors look (0 = equal). Weighted RGB distance ("redmean"), close enough
 * to human perception to find the most similar filament.
 */
export function colorDistance(a, b) {
  const [r1, g1, b1] = channels(a);
  const [r2, g2, b2] = channels(b);
  const mean = (r1 + r2) / 2;
  return Math.sqrt(
    (2 + mean / 256) * (r1 - r2) ** 2 +
      4 * (g1 - g2) ** 2 +
      (2 + (255 - mean) / 256) * (b1 - b2) ** 2,
  );
}

function channels(hex) {
  const value = parseInt(normalizeHex(hex).slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}
