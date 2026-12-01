// PixelForge AI desktop — MCP service supervision state machine (embed v1,
// Task 8). Pure logic, no Node imports: the platform launcher is injected
// via startService, so unit tests drive the whole lifecycle without real
// processes.
//
// Safety context: this manages the project's OWN bundled pixel-art
// mini-service (127.0.0.1 only) so the desktop app can offer MCP tools
// without a separate terminal window.
//
// Lifecycle:
//   • already healthy on the port (user runs dev.sh) → ADOPT, no double-bind
//   • not running → start it via the injected launcher, wait for /health
//   • unexpected exit → bounded restart with backoff
//   • app quit → stop the child WE own (an adopted server stays with its owner)

export interface McpSupervisorOptions {
  port: number;
  logger: {
    log: (msg: string, data?: unknown) => void;
    warn: (msg: string, data?: unknown) => void;
    error: (msg: string, data?: unknown) => void;
  };
  fetchImpl: (url: string, init?: { signal: AbortSignal }) => Promise<{ ok: boolean }>;
  /** starts the local service; returns null when it could not be started */
  startService: () => SpawnedService | null;
  /** Dev may adopt a known local server; packaged apps must own their server. */
  adoptExisting?: boolean;
  healthTimeoutMs?: number;
  maxRestarts?: number;
}

export interface SpawnedService {
  pid?: number;
  /** graceful stop of the child WE launched (never an adopted one) */
  stop(): void;
  onExit(listener: (code: number | null) => void): void;
}

export type McpSupervisorState =
  | { kind: 'stopped' }
  | { kind: 'adopted' }
  | { kind: 'running'; pid: number | null }
  | { kind: 'failed'; reason: string };

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createAttemptSignal(timeoutMs: number, parent?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      parent.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onParentAbort);
    },
  };
}

export class McpSupervisor {
  private service: SpawnedService | null = null;
  private stopping = false;
  private restarts = 0;
  private generation = 0;
  private runAbort: AbortController | null = null;

  state: McpSupervisorState = { kind: 'stopped' };

  constructor(private readonly options: McpSupervisorOptions) {}

  private url(): string {
    return `http://127.0.0.1:${this.options.port}`;
  }

  private say(level: 'log' | 'warn' | 'error', msg: string, data?: unknown): void {
    this.options.logger[level](`[mcp-supervisor] ${msg}`, data ?? '');
  }

  private async healthy(parentSignal?: AbortSignal): Promise<boolean> {
    if (parentSignal?.aborted) return false;
    const { signal, cleanup } = createAttemptSignal(1500, parentSignal);
    try {
      const res = await this.options.fetchImpl(`${this.url()}/health`, { signal });
      return res.ok;
    } catch {
      return false;
    } finally {
      cleanup();
    }
  }

  /**
   * Ensure the MCP endpoint answers. Safe to call repeatedly — ADOPTS an
   * already-running service instead of double-binding the port.
   */
  async start(): Promise<McpSupervisorState> {
    if (this.state.kind === 'running' || this.state.kind === 'adopted') return this.state;
    const gen = ++this.generation;
    this.runAbort?.abort();
    const abort = new AbortController();
    this.runAbort = abort;
    this.stopping = false;
    this.restarts = 0;

    if (await this.healthy(abort.signal)) {
      if (this.stopping || this.generation !== gen) return this.state;
      if (this.options.adoptExisting === false) {
        this.state = { kind: 'failed', reason: 'MCP port is already occupied by an unverified process' };
        this.say('error', this.state.reason);
        return this.state;
      }
      this.state = { kind: 'adopted' };
      this.say('log', 'adopted — a healthy MCP server already answers on the port');
      return this.state;
    }
    if (this.stopping || this.generation !== gen) return this.state;
    return this.runUntilHealthy(gen, abort.signal);
  }

  private async runUntilHealthy(gen: number, signal: AbortSignal): Promise<McpSupervisorState> {
    if (this.stopping || this.generation !== gen || signal.aborted) {
      return this.state;
    }
    const started = this.options.startService();
    if (!started) {
      if (this.generation === gen && !this.stopping) {
        this.state = { kind: 'failed', reason: 'could not start the local MCP service' };
        this.say('error', this.state.reason);
      }
      return this.state;
    }
    this.service = started;
    let startedExited = false;
    const attemptAbort = new AbortController();
    const onRunAbort = () => attemptAbort.abort();
    signal.addEventListener('abort', onRunAbort, { once: true });

    started.onExit((code) => {
      startedExited = true;
      attemptAbort.abort();
      if (this.stopping || this.generation !== gen || this.service !== started) return;
      this.say('warn', 'service exited unexpectedly', { code });
      this.service = null;
      void this.scheduleRestart(gen, signal);
    });

    try {
      const deadline = Date.now() + (this.options.healthTimeoutMs ?? 15_000);
      while (Date.now() < deadline && !this.stopping && this.generation === gen && !startedExited) {
        if (await this.healthy(attemptAbort.signal)) {
          if (this.stopping || this.generation !== gen || startedExited || this.service !== started) {
            return this.state;
          }
          this.state = { kind: 'running', pid: started.pid ?? null };
          this.say('log', 'healthy', { pid: started.pid ?? null, port: this.options.port });
          return this.state;
        }
        await sleepAbortable(400, attemptAbort.signal);
      }

      // Stopped or superseded by a newer start/restart: resolve cleanly without hanging
      // and without touching any newly restarted child process.
      if (this.stopping || this.generation !== gen) {
        if (this.service === started) {
          this.service = null;
          started.stop();
        }
        return this.state;
      }

      // Child exited mid-poll: onExit already cleared this.service and scheduled restart.
      if (startedExited) {
        return this.state;
      }

      // Genuine health timeout for THIS child instance only.
      this.state = { kind: 'failed', reason: 'health check timeout' };
      this.say('error', 'health check timeout — stopping the service we own');
      if (this.service === started) {
        this.service = null;
      }
      started.stop();
      return this.state;
    } finally {
      signal.removeEventListener('abort', onRunAbort);
    }
  }

  private async scheduleRestart(gen: number, signal: AbortSignal): Promise<void> {
    const maxRestarts = this.options.maxRestarts ?? 3;
    if (this.stopping || this.generation !== gen || signal.aborted) return;
    if (this.restarts >= maxRestarts) {
      this.state = { kind: 'failed', reason: `service kept exiting (restarts: ${this.restarts})` };
      this.say('error', 'restart budget exhausted — giving up');
      return;
    }
    this.restarts += 1;
    const backoff = Math.min(8000, 500 * 2 ** this.restarts);
    this.say('log', `restart ${this.restarts}/${maxRestarts} in ${backoff}ms`);
    await sleepAbortable(backoff, signal);
    if (this.stopping || this.generation !== gen || signal.aborted) return;
    if (await this.healthy(signal)) {
      if (this.stopping || this.generation !== gen || signal.aborted) return;
      if (this.options.adoptExisting === false) {
        this.state = { kind: 'failed', reason: 'MCP port was claimed by an unverified process' };
        this.say('error', this.state.reason);
        return;
      }
      // another owner took the port while we were down — adopt, stop watching
      this.state = { kind: 'adopted' };
      this.say('log', 'port recovered by another owner — adopted');
      return;
    }
    if (this.stopping || this.generation !== gen || signal.aborted) return;
    await this.runUntilHealthy(gen, signal);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.generation += 1;
    this.runAbort?.abort();
    this.runAbort = null;
    if (this.state.kind === 'adopted') {
      // we did NOT start it — its owner (dev.sh, terminal) owns the lifecycle
      this.say('log', 'stopping supervisor — adopted server left running');
      this.state = { kind: 'stopped' };
      return;
    }
    const owned = this.service;
    this.service = null;
    owned?.stop();
    this.state = { kind: 'stopped' };
  }
}
