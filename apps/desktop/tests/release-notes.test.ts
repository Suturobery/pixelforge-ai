import { describe, expect, test } from 'bun:test';

import {
  buildReleaseApiUrl,
  buildReleaseUrl,
  formatUpdateError,
  htmlOrMarkdownToPlainText,
  isTransientUpdateError,
  normalizeReleaseNotes,
} from '../src/update/release-notes';

describe('desktop update release-notes helpers', () => {
  test('builds valid GitHub release & API URLs and rejects invalid tags', () => {
    expect(buildReleaseUrl('0.9.4')).toBe('https://github.com/Suturobery/pixelforge-ai/releases/tag/v0.9.4');
    expect(buildReleaseUrl('v1.0.0-beta.1')).toBe(
      'https://github.com/Suturobery/pixelforge-ai/releases/tag/v1.0.0-beta.1',
    );
    expect(buildReleaseApiUrl('0.9.4')).toBe(
      'https://api.github.com/repos/Suturobery/pixelforge-ai/releases/tags/v0.9.4',
    );
    expect(buildReleaseUrl('../evil')).toBeUndefined();
    expect(buildReleaseUrl('')).toBeUndefined();
  });

  test('strips HTML tags & scripts safely while preserving headings, bullets, and entities', () => {
    const html = `
      <h2>What's New</h2>
      <script>alert('xss')</script>
      <ul>
        <li><strong>Manual updates</strong>: no auto-download on startup</li>
        <li>Added <code>GitHub</code> star button &amp; release notes view</li>
      </ul>
    `;
    const plain = htmlOrMarkdownToPlainText(html);
    expect(plain).not.toContain('<script>');
    expect(plain).not.toContain('alert(');
    expect(plain).toContain("## What's New");
    expect(plain).toContain('- **Manual updates**: no auto-download on startup');
    expect(plain).toContain('- Added `GitHub` star button & release notes view');
  });

  test('normalizes electron-updater multi-version releaseNotes arrays', () => {
    const out = normalizeReleaseNotes([
      { version: '0.9.4', note: '<p>Manual download icon</p>' },
      { version: '0.9.3', note: '<p>Layout polish</p>' },
    ]);
    expect(out).toBe('## v0.9.4\nManual download icon\n\n## v0.9.3\nLayout polish');
    expect(normalizeReleaseNotes(null)).toBeUndefined();
    expect(normalizeReleaseNotes('   ')).toBeUndefined();
  });

  test('sanitizes raw GitHub 502 HTML updater errors and flags transient failures', () => {
    const raw502 = new Error(
      '502 "method: GET url: https://github.com/Suturobery/pixelforge-ai/releases.atom\\n\\n Data:\\n <!DOCTYPE html><!-- Hello future GitHubber! -->"',
    );
    expect(isTransientUpdateError(raw502)).toBe(true);
    const msg = formatUpdateError(raw502);
    expect(msg).toContain('HTTP 502');
    expect(msg).not.toContain('<!DOCTYPE');
    expect(msg).not.toContain('GitHubber');

    expect(formatUpdateError(new Error('net::ERR_INTERNET_DISCONNECTED'))).toContain('internet connection');
    expect(formatUpdateError(new Error('Custom failure\nData:\n<!DOCTYPE html><body>oops</body>'))).toBe(
      'Custom failure',
    );
  });
});
