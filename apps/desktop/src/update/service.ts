// PixelForge AI desktop — software updates (manual download, user-controlled).
//
// electron-updater, fail-safe by design:
//   • NO-OP unless packaged AND an update feed is configured
//     (PF_UPDATE_PUBLISH env = generic provider base URL, or the
//     electron-builder.yml `publish` block when releases live on GitHub).
//   • Without a feed, check() answers { state: 'no-feed' } — the Settings
//     card shows an honest message instead of pretending.
//   • Never auto-downloads or auto-installs on startup: startup checks for
//     new versions read-only, surfaces the release description + download icon,
//     and only downloads / installs when the user explicitly clicks Download
//     and Restart & Install.

import { app, BrowserWindow, ipcMain } from 'electron';

import type { Logger } from '../logger';
import {
  buildReleaseApiUrl,
  buildReleaseUrl,
  formatUpdateError,
  isTransientUpdateError,
  normalizeReleaseNotes,
} from './release-notes';

export interface UpdateStatus {
  state: 'no-feed' | 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  info?: string;
  version?: string;
  progress?: number;
  releaseNotes?: string;
  releaseDate?: string;
  releaseUrl?: string;
}

interface AvailableUpdateMeta {
  version?: string;
  releaseNotes?: string;
  releaseDate?: string;
  releaseUrl?: string;
}

export class UpdateService {
  private autoUpdater: import('electron-updater').AppUpdater | null = null;
  private updaterInitPromise: Promise<import('electron-updater').AppUpdater | null> | null = null;
  private status: UpdateStatus = { state: 'no-feed', info: 'not packaged' };
  private availableMeta: AvailableUpdateMeta = {};
  private listeners = new Set<(s: UpdateStatus) => void>();

  constructor(private readonly logger: Logger) {}

  /** True when a feed exists — electron-updater only initializes then.
   *  Feed sources: the app-update.yml electron-builder embedded (built via
   *  scripts/dist.cjs with PF_UPDATE_URL / GH_REPO) or the runtime override. */
  private feedConfigured(): boolean {
    if (!app.isPackaged) return false;
    if (process.env.PF_UPDATE_PUBLISH) return true;
    // packaged-with-feed detection: electron-updater reads resources/app-update.yml
    try {
      const fs = require('node:fs') as typeof import('node:fs');
      const path = require('node:path') as typeof import('node:path');
      const yml = path.join(process.resourcesPath, 'app-update.yml');
      return fs.existsSync(yml);
    } catch {
      return false;
    }
  }

  /** Delayed read-only startup check + periodic 4h poll (never auto-downloads). */
  scheduleStartupCheck(): void {
    if (!this.feedConfigured()) return;
    setTimeout(() => {
      void this.check();
    }, 10_000).unref();
    setInterval(() => {
      if (this.status.state === 'checking' || this.status.state === 'downloading' || this.status.state === 'downloaded') {
        return;
      }
      void this.check();
    }, 4 * 60 * 60 * 1000).unref();
  }

  private async fetchReleaseNotesFallback(version: string): Promise<void> {
    const apiUrl = buildReleaseApiUrl(version);
    if (!apiUrl) return;
    try {
      const res = await fetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'PixelForge-AI-Desktop',
        },
        signal: AbortSignal.timeout(4_000),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { body?: unknown; published_at?: unknown; html_url?: unknown };
      const notes = normalizeReleaseNotes(data?.body);
      if (!notes) return;
      if (this.availableMeta.version !== version) return;
      const releaseDate =
        this.availableMeta.releaseDate ??
        (typeof data.published_at === 'string' && data.published_at ? data.published_at : undefined);
      const releaseUrl =
        this.availableMeta.releaseUrl ??
        (typeof data.html_url === 'string' && data.html_url.startsWith('https://github.com/')
          ? data.html_url
          : buildReleaseUrl(version));
      this.availableMeta = {
        ...this.availableMeta,
        releaseNotes: notes,
        releaseDate,
        releaseUrl,
      };
      if (
        this.status.state === 'available' ||
        this.status.state === 'downloading' ||
        this.status.state === 'downloaded'
      ) {
        this.set({
          ...this.status,
          ...this.availableMeta,
        });
      }
    } catch {
      // Best-effort enrichment only; never fail or overwrite update status.
    }
  }

  private async ensureUpdater(): Promise<import('electron-updater').AppUpdater | null> {
    if (this.autoUpdater) return this.autoUpdater;
    if (!this.feedConfigured()) return null;
    if (this.updaterInitPromise) return this.updaterInitPromise;
    this.updaterInitPromise = (async () => {
      try {
        const { autoUpdater } = await import('electron-updater');
        autoUpdater.autoDownload = false;
        autoUpdater.autoInstallOnAppQuit = false;
        if (process.env.PF_UPDATE_PUBLISH) {
          autoUpdater.setFeedURL({ provider: 'generic', url: process.env.PF_UPDATE_PUBLISH });
        }
        autoUpdater.on('checking-for-update', () => this.set({ state: 'checking', info: 'checking for updates…' }));
        autoUpdater.on('update-available', (i) => {
          const version = i?.version;
          const releaseNotes = normalizeReleaseNotes(i?.releaseNotes);
          const releaseDate = typeof i?.releaseDate === 'string' && i.releaseDate ? i.releaseDate : undefined;
          const releaseUrl = buildReleaseUrl(version);
          this.availableMeta = { version, releaseNotes, releaseDate, releaseUrl };
          this.set({
            state: 'available',
            ...this.availableMeta,
            info: version ? `Update v${version} available` : 'New update available',
          });
          if (!releaseNotes && version) {
            void this.fetchReleaseNotesFallback(version);
          }
        });
        autoUpdater.on('update-not-available', () => {
          this.availableMeta = {};
          this.set({ state: 'not-available', info: 'you are up to date' });
        });
        autoUpdater.on('download-progress', (p) =>
          this.set({
            state: 'downloading',
            ...this.availableMeta,
            progress: Math.max(0, Math.min(100, Math.round(p.percent))),
            info: this.availableMeta.version
              ? `Downloading v${this.availableMeta.version}… ${Math.round(p.percent)}%`
              : `Downloading… ${Math.round(p.percent)}%`,
          }),
        );
        autoUpdater.on('update-downloaded', (i) => {
          const version = i?.version ?? this.availableMeta.version;
          const releaseNotes = normalizeReleaseNotes(i?.releaseNotes) ?? this.availableMeta.releaseNotes;
          const releaseDate =
            (typeof i?.releaseDate === 'string' && i.releaseDate ? i.releaseDate : undefined) ??
            this.availableMeta.releaseDate;
          const releaseUrl = buildReleaseUrl(version) ?? this.availableMeta.releaseUrl;
          this.availableMeta = { version, releaseNotes, releaseDate, releaseUrl };
          this.set({
            state: 'downloaded',
            ...this.availableMeta,
            progress: 100,
            info: version ? `Update v${version} ready — restart to install` : 'Update ready — restart to install',
          });
        });
        autoUpdater.on('error', (e) => {
          this.logger.warn('update.error', { raw: String(e?.message ?? e).slice(0, 300) });
          this.set({
            state: 'error',
            ...this.availableMeta,
            info: formatUpdateError(e),
          });
        });
        this.autoUpdater = autoUpdater;
        return autoUpdater;
      } catch (err) {
        this.logger.error('update.init.failed', { err: String(err) });
        this.updaterInitPromise = null;
        return null;
      }
    })();
    return this.updaterInitPromise;
  }

  private set(next: UpdateStatus): void {
    this.status = next;
    this.logger.info('update.status', {
      state: next.state,
      version: next.version,
      progress: next.progress,
      info: next.info,
      hasReleaseNotes: Boolean(next.releaseNotes),
    });
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed() && !w.webContents.isDestroyed()) {
        w.webContents.send('pf:app-update-status', next);
      }
    }
    for (const fn of this.listeners) fn(next);
  }

  onUpdateStatus(fn: (s: UpdateStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  current(): UpdateStatus {
    return this.status;
  }

  async check(): Promise<UpdateStatus> {
    if (!app.isPackaged) {
      this.set({ state: 'no-feed', info: 'dev build — updates apply to packaged installs' });
      return this.status;
    }
    if (!this.feedConfigured()) {
      this.set({ state: 'no-feed', info: 'no update feed configured (set PF_UPDATE_PUBLISH or publish block)' });
      return this.status;
    }
    const updater = await this.ensureUpdater();
    if (!updater) {
      this.set({ state: 'error', info: 'updater init failed' });
      return this.status;
    }
    try {
      await updater.checkForUpdates();
    } catch (err) {
      if (isTransientUpdateError(err)) {
        // GitHub's releases.atom occasionally returns a brief 502/503 — retry once cleanly.
        await new Promise((r) => setTimeout(r, 1500));
        try {
          await updater.checkForUpdates();
          return this.status;
        } catch (retryErr) {
          this.set({
            state: 'error',
            ...this.availableMeta,
            info: formatUpdateError(retryErr),
          });
          return this.status;
        }
      }
      this.set({
        state: 'error',
        ...this.availableMeta,
        info: formatUpdateError(err),
      });
    }
    return this.status;
  }

  async download(): Promise<UpdateStatus> {
    if (!app.isPackaged || !this.feedConfigured()) return this.status;
    if (this.status.state === 'downloading' || this.status.state === 'downloaded') {
      return this.status;
    }
    const updater = await this.ensureUpdater();
    if (!updater) {
      this.set({ state: 'error', ...this.availableMeta, info: 'updater init failed' });
      return this.status;
    }
    if (!this.availableMeta.version) {
      await this.check();
      if (this.status.state !== 'available') return this.status;
    }
    this.set({
      state: 'downloading',
      ...this.availableMeta,
      progress: 0,
      info: this.availableMeta.version
        ? `Downloading v${this.availableMeta.version}… 0%`
        : 'Downloading update…',
    });
    try {
      await updater.downloadUpdate();
    } catch (err) {
      this.set({
        state: 'error',
        ...this.availableMeta,
        info: formatUpdateError(err),
      });
    }
    return this.status;
  }

  install(): void {
    if (this.status.state !== 'downloaded') return;
    this.autoUpdater?.quitAndInstall();
  }

  register(): void {
    ipcMain.handle('pf:app-update-status', () => this.current());
    ipcMain.handle('pf:app-update-check', async () => await this.check());
    ipcMain.handle('pf:app-update-download', async () => await this.download());
    ipcMain.handle('pf:app-update-install', () => {
      this.install();
      return { ok: this.status.state === 'downloaded' };
    });
  }
}
