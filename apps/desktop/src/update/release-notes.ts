// PixelForge AI desktop — release notes normalization & GitHub release URLs.
// Pure helpers kept separate from Electron so they are directly unit-testable.

export const GITHUB_REPO_URL = 'https://github.com/Suturobery/pixelforge-ai';
export const GITHUB_RELEASES_API_BASE = 'https://api.github.com/repos/Suturobery/pixelforge-ai/releases/tags';

const MAX_RELEASE_NOTES_CHARS = 12_000;
const SEMVER_TAG_RE = /^v?[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/;

export function buildReleaseUrl(version?: string | null): string | undefined {
  if (!version) return undefined;
  const trimmed = version.trim();
  if (!SEMVER_TAG_RE.test(trimmed)) return undefined;
  const tag = trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
  return `${GITHUB_REPO_URL}/releases/tag/${tag}`;
}

export function buildReleaseApiUrl(version?: string | null): string | undefined {
  if (!version) return undefined;
  const trimmed = version.trim();
  if (!SEMVER_TAG_RE.test(trimmed)) return undefined;
  const tag = trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
  return `${GITHUB_RELEASES_API_BASE}/${encodeURIComponent(tag)}`;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

/**
 * Convert HTML or Markdown release notes from electron-updater / GitHub into
 * clean, safe plain-text Markdown (never passed to dangerouslySetInnerHTML).
 */
export function htmlOrMarkdownToPlainText(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n');

  // If GitHub / electron-updater returned rendered HTML, preserve structure
  // before stripping tags.
  if (/<[a-z][\s\S]*?>/i.test(text)) {
    text = text
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
      .replace(/<h[4-6][^>]*>([\s\S]*?)<\/h[4-6]>/gi, '\n### $1\n')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|ul|ol|blockquote|pre|tr)>/gi, '\n')
      .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
      .replace(/<[^>]+>/g, '');
  }

  text = decodeHtmlEntities(text);

  // Normalize lines and whitespace while preserving section breaks & bullets.
  const cleanedLines = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());

  const collapsed = cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (collapsed.length <= MAX_RELEASE_NOTES_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_RELEASE_NOTES_CHARS).trimEnd()}\n\n…`;
}

/**
 * Normalize electron-updater's `UpdateInfo.releaseNotes`, which may be a string,
 * an array of `{ version, note }` entries, or null/undefined.
 */
export function normalizeReleaseNotes(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    const cleaned = htmlOrMarkdownToPlainText(raw);
    return cleaned.length > 0 ? cleaned : undefined;
  }

  if (Array.isArray(raw)) {
    const sections: string[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as { version?: unknown; note?: unknown };
      if (typeof obj.note !== 'string' || !obj.note.trim()) continue;
      const note = htmlOrMarkdownToPlainText(obj.note);
      if (!note) continue;
      const version = typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : null;
      sections.push(version && raw.length > 1 ? `## v${version.replace(/^v/, '')}\n${note}` : note);
    }
    const joined = sections.join('\n\n').trim();
    if (!joined) return undefined;
    return joined.length <= MAX_RELEASE_NOTES_CHARS
      ? joined
      : `${joined.slice(0, MAX_RELEASE_NOTES_CHARS).trimEnd()}\n\n…`;
  }

  return undefined;
}

/** True when an updater error is a transient upstream/network blip worth retrying once. */
export function isTransientUpdateError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return /\b(502|503|504|520|522|524)\b|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(raw);
}

/**
 * Convert noisy electron-updater errors (which often include raw HTTP 502 HTML
 * bodies from GitHub) into a concise, human-readable status message.
 */
export function formatUpdateError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const httpMatch = raw.match(/\b(502|503|504|520|522|524)\b/);
  if (httpMatch) {
    return `GitHub Releases is temporarily unavailable (HTTP ${httpMatch[1]}). Click Check again in a moment.`;
  }
  if (/\b429\b|rate limit/i.test(raw)) {
    return 'GitHub temporarily rate-limited update checks (HTTP 429). Try again in a few minutes.';
  }
  if (/\b404\b/.test(raw) && /releases\.atom|latest.*\.yml/i.test(raw)) {
    return 'Release metadata is still publishing on GitHub. Try again in a minute.';
  }
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|ERR_NAME_NOT_RESOLVED|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ERR_CONNECTION/i.test(raw)) {
    return 'Could not reach GitHub — check your internet connection and try again.';
  }
  // Never dump raw HTML or `Data: <!DOCTYPE ...>` blobs into Settings
  const stripped = raw
    .replace(/\s*Data:\s*[\s\S]*$/i, '')
    .replace(/<!DOCTYPE[\s\S]*$/i, '')
    .replace(/<html[\s\S]*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return 'Update check failed. Try again in a moment.';
  return stripped.length > 160 ? `${stripped.slice(0, 159)}…` : stripped;
}
