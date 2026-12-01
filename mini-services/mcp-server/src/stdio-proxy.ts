/**
 * PixelForge AI — stdio proxy (v3.1 §5.1: "stdio proxy for spawn-based
 * clients"). Bridges a process-based MCP client (stdin/stdout JSON-RPC lines)
 * to the PixelForge Streamable-HTTP endpoint strictly on 127.0.0.1.
 *
 * Env:
 *   PF_MCP_URL    default http://127.0.0.1:3030/mcp
 *   PF_MCP_TOKEN  required — the paired client token (Bearer)
 *
 * Security:
 *   • Outbound HTTP uses node:http with a literal `hostname: '127.0.0.1'` and
 *     literal `path: '/mcp'` (never follows redirects), so `PF_MCP_TOKEN` can
 *     only ever be sent to the local loopback MCP server.
 *
 * The proxy is auth-transparent: it forwards one JSON-RPC message per line
 * and accepts both JSON and SSE responses, tracking the Mcp-Session-Id across
 * the initialize handshake. Notifications (no id) received from the server are
 * printed to stderr for observability.
 */
import http from 'node:http';

const LOOPBACK_HOST = '127.0.0.1';
const MCP_PATH = '/mcp';

/**
 * Parse and strictly validate the local MCP loopback port from `PF_MCP_URL`.
 * Only `http://` loopback hosts (`127.0.0.1`, `localhost`, `::1`) on `/mcp`
 * are accepted, and only the validated numeric port is returned.
 */
export function resolveLoopbackMcpPort(rawUrl?: string): number {
  const candidate = rawUrl?.trim() || 'http://127.0.0.1:3030/mcp';
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`[pf-mcp-proxy] Invalid PF_MCP_URL: ${candidate}`);
  }
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]' ||
    parsed.hostname === '::1';
  if (parsed.protocol !== 'http:' || !isLoopback) {
    throw new Error(`[pf-mcp-proxy] PF_MCP_URL must use http:// on loopback (127.0.0.1/localhost), got: ${candidate}`);
  }
  const port = parsed.port ? Number(parsed.port) : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`[pf-mcp-proxy] Invalid port in PF_MCP_URL: ${candidate}`);
  }
  if (parsed.pathname !== MCP_PATH) {
    throw new Error(`[pf-mcp-proxy] PF_MCP_URL path must be /mcp, got: ${parsed.pathname}`);
  }
  return port;
}

/**
 * Parse and strictly constrain the local MCP endpoint to loopback `127.0.0.1`
 * on an explicit numeric port and `/mcp` path.
 */
export function resolveLoopbackMcpEndpoint(rawUrl?: string): string {
  return `http://${LOOPBACK_HOST}:${resolveLoopbackMcpPort(rawUrl)}${MCP_PATH}`;
}

let loopbackPort = 3030;
const TOKEN = process.env.PF_MCP_TOKEN;

if (import.meta.main) {
  try {
    loopbackPort = resolveLoopbackMcpPort(process.env.PF_MCP_URL);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }

  if (!TOKEN) {
    console.error('[pf-mcp-proxy] PF_MCP_TOKEN is required (the paired client token)');
    process.exit(2);
  }
}

let sessionId: string | null = null;

interface RpcMessage {
  id?: string | number | null;
  method?: string;
  result?: unknown;
  error?: unknown;
  params?: unknown;
}

function handleServerMessage(msg: RpcMessage): void {
  // notifications / server requests have no id echo — surface on stderr
  if (msg.id === undefined || msg.id === null) {
    process.stderr.write(`[pf-mcp-proxy] notification: ${JSON.stringify(msg)}\n`);
    return;
  }
  process.stdout.write(JSON.stringify(msg) + '\n');
}

/**
 * Send one JSON-RPC line strictly to literal loopback `127.0.0.1:/mcp`.
 * `node:http` never follows redirects automatically and binds the request host
 * to the constant `'127.0.0.1'` so `PF_MCP_TOKEN` cannot leave loopback.
 */
function postLoopback(body: string, msgId: RpcMessage['id']): Promise<void> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(body, 'utf8');
    const headers: Record<string, string | number> = {
      'content-type': 'application/json',
      'content-length': payload.byteLength,
      // spec: Streamable-HTTP clients MUST accept BOTH content types
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${TOKEN}`,
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: loopbackPort,
        path: '/mcp',
        method: 'POST',
        headers,
      },
      (res) => {
        const sidHeader = res.headers['mcp-session-id'];
        const sid = Array.isArray(sidHeader) ? sidHeader[0] : sidHeader;
        if (sid) sessionId = sid;

        const status = res.statusCode ?? 0;
        const ctHeader = res.headers['content-type'];
        const contentType = (Array.isArray(ctHeader) ? ctHeader[0] : ctHeader) ?? '';

        if (status < 200 || status >= 300) {
          let errText = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (errText.length < 300) errText += chunk;
          });
          res.on('end', () => {
            process.stdout.write(
              JSON.stringify({
                jsonrpc: '2.0',
                id: msgId ?? null,
                error: { code: -32000, message: `HTTP ${status}: ${errText.slice(0, 300)}` },
              }) + '\n'
            );
            resolve();
          });
          res.on('error', reject);
          return;
        }

        if (contentType.includes('text/event-stream')) {
          let buffer = '';
          let settled = false;
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            if (settled) return;
            buffer += chunk;
            let idx: number;
            while ((idx = buffer.indexOf('\n')) >= 0) {
              const rawLine = buffer.slice(0, idx).trim();
              buffer = buffer.slice(idx + 1);
              if (!rawLine.startsWith('data:')) continue;
              const data = rawLine.slice(5).trim();
              if (!data || data === '[DONE]') continue;
              try {
                const parsed = JSON.parse(data) as RpcMessage;
                if (parsed.id === undefined || parsed.id === null || parsed.id === msgId) {
                  handleServerMessage(parsed);
                  if (parsed.id !== undefined && parsed.id !== null) {
                    settled = true;
                    res.destroy();
                    resolve();
                    return;
                  }
                }
              } catch {
                /* keep reading */
              }
            }
          });
          res.on('end', () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          });
          res.on('error', (err) => {
            if (!settled) {
              settled = true;
              reject(err);
            }
          });
          return;
        }

        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          text += chunk;
        });
        res.on('end', () => {
          if (text.trim()) {
            try {
              handleServerMessage(JSON.parse(text) as RpcMessage);
            } catch {
              process.stdout.write(
                JSON.stringify({ jsonrpc: '2.0', id: msgId ?? null, error: { code: -32603, message: 'Invalid JSON from server' } }) + '\n'
              );
            }
          }
          resolve();
        });
        res.on('error', reject);
      }
    );

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function handleLine(line: string): Promise<void> {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg: RpcMessage;
  try {
    msg = JSON.parse(trimmed) as RpcMessage;
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    return;
  }
  try {
    await postLoopback(trimmed, msg.id);
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id ?? null,
        error: { code: -32000, message: `Proxy transport error: ${err instanceof Error ? err.message : 'unknown'}` },
      }) + '\n'
    );
  }
}

if (import.meta.main) {
  const decoder = new TextDecoder();
  let pending = '';
  process.stdin.on('data', (chunk: Uint8Array) => {
    pending += decoder.decode(chunk, { stream: true });
    let idx: number;
    while ((idx = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, idx);
      pending = pending.slice(idx + 1);
      void handleLine(line);
    }
  });
  process.stdin.on('end', () => {
    if (pending.trim()) void handleLine(pending);
  });
  process.stdin.on('error', (err) => {
    console.error('[pf-mcp-proxy] stdin error:', err);
    process.exit(1);
  });

  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
}
