// PixelForge AI — Help & feedback dialog (Tools rail).
//
// Zero-backend reporting via Discord or GitHub Issues: builds a clean
// Markdown report with optional auto-diagnostics and desktop log tail,
// copies it to the clipboard, and opens Discord or a pre-filled GitHub Issue.
// Works offline too (Copy report always succeeds).

'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useEditor, getActiveClip } from '@/lib/pixelforge/store'
import { copyText, isDesktop, desktopLogsTail } from '@/lib/pixelforge/desktop-bridge'
import { useToast } from '@/hooks/use-toast'
import { Button } from '@/components/ui/button'
import {
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Github,
  HelpCircle,
  Lightbulb,
  MessageCircle,
  X,
} from 'lucide-react'

/** Official PixelForge AI community Discord invite. Single knob — change here only. */
export const DISCORD_INVITE_URL = 'https://discord.gg/2f5MvmAqF'

/** Official GitHub issue tracker for direct bug reports & feature requests. */
export const GITHUB_ISSUES_URL = 'https://github.com/Suturobery/pixelforge-ai/issues/new'

const TYPES = [
  { id: 'bug', label: 'Bug report', channel: '#bug-reports', ghLabel: 'bug', icon: Bug },
  { id: 'idea', label: 'Idea', channel: '#feature-ideas', ghLabel: 'enhancement', icon: Lightbulb },
  { id: 'question', label: 'Question', channel: '#help-and-mcp', ghLabel: 'question', icon: MessageCircle },
] as const

type FeedbackType = (typeof TYPES)[number]['id']

function sanitizeFence(text: string): string {
  return text.replace(/```/g, '` ` `')
}

function openExternalUrl(url: string): boolean {
  try {
    // Open synchronously inside the click handler so browsers never block the
    // popup after an async clipboard await; Electron intercepts window.open
    // via setWindowOpenHandler and forwards to shell.openExternal.
    const win = window.open(url, '_blank', 'noopener,noreferrer')
    if (win) return true
    // Fallback anchor click for environments where window.open returns null
    const a = document.createElement('a')
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    a.remove()
    return true
  } catch {
    return false
  }
}

export function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open || typeof document === 'undefined') return null
  return <FeedbackDialogBody onClose={onClose} />
}

function FeedbackDialogBody({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const tool = useEditor((s) => s.tool)
  const activeClip = useMemo(() => getActiveClip({ project, activeClipId }), [project, activeClipId])
  const { toast } = useToast()

  const desktop = typeof window !== 'undefined' && isDesktop()
  const [type, setType] = useState<FeedbackType>('bug')
  const [message, setMessage] = useState('')
  const [withDiag, setWithDiag] = useState(true)
  const [withLogs, setWithLogs] = useState(true)
  const [logsLoading, setLogsLoading] = useState(desktop)
  const [logTail, setLogTail] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const activeType = TYPES.find((t) => t.id === type) ?? TYPES[0]
  const typeLabel = activeType.label
  const targetChannel = activeType.channel

  // Focus textarea on open & support Escape to close
  useEffect(() => {
    textareaRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [onClose])

  // Fetch desktop log tail once per dialog open
  useEffect(() => {
    if (!desktop) return
    let alive = true
    void desktopLogsTail()
      .then((r) => {
        if (!alive) return
        setLogTail(r ? r.text : null)
        setLogsLoading(false)
      })
      .catch(() => {
        if (!alive) return
        setLogTail(null)
        setLogsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [desktop])

  const previewText = useMemo(() => {
    const lines = [
      `**[${typeLabel}]**`,
      '',
      message.trim() || '(describe what happened here)',
    ]
    if (withDiag) {
      const diagLines = [
        `runtime: ${desktop ? 'desktop' : 'web'}`,
        `project: ${project.name} (${project.width}×${project.height} · ${project.clips.length} clip${project.clips.length === 1 ? '' : 's'})`,
        `clip: ${activeClip?.name ?? '?'} · frames: ${activeClip?.frames.length ?? '?'} · tool: ${tool}`,
        `viewport: ${typeof window !== 'undefined' ? `${window.innerWidth}×${window.innerHeight}` : '?'}`,
        `ua: ${typeof navigator !== 'undefined' ? navigator.userAgent : ''}`,
      ]
      lines.push('', '**Diagnostics**', '```text', ...diagLines, '```')
    }
    if (withLogs && logTail) {
      lines.push('', '**App log tail**', '```log', sanitizeFence(logTail.trimEnd()), '```')
    }
    return lines.join('\n')
  }, [typeLabel, message, withDiag, withLogs, logTail, desktop, project.name, project.width, project.height, project.clips.length, activeClip, tool])

  const buildReportWithTimestamp = (): string => {
    if (!withDiag) return previewText
    const stamp = `sent: ${new Date().toISOString()}`
    const idx = previewText.indexOf('\n```', previewText.indexOf('**Diagnostics**'))
    if (idx === -1) return previewText
    return `${previewText.slice(0, idx)}\n${stamp}${previewText.slice(idx)}`
  }

  const flashCopied = () => {
    setCopied(true)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => {
      setCopied(false)
      copiedTimerRef.current = null
    }, 1800)
  }

  const copyReport = async () => {
    const text = buildReportWithTimestamp()
    try {
      await copyText(text)
      flashCopied()
      toast({
        title: 'Report copied',
        description: `Paste it in ${targetChannel} on Discord or a GitHub Issue.`,
      })
    } catch {
      toast({
        title: 'Copy failed',
        description: 'Clipboard unavailable — expand "Preview report" below and copy manually.',
        variant: 'destructive',
      })
    }
  }

  const copyAndOpenDiscord = () => {
    const text = buildReportWithTimestamp()
    // Open synchronously first so popup blockers never block the Discord tab
    openExternalUrl(DISCORD_INVITE_URL)
    void copyText(text)
      .then(() => {
        flashCopied()
        toast({
          title: 'Report copied — opening Discord',
          description: `Paste it in ${targetChannel} (Ctrl+V).`,
        })
      })
      .catch(() => {
        toast({
          title: 'Opening Discord',
          description: `Clipboard was blocked — expand "Preview report" to copy and post in ${targetChannel}.`,
        })
      })
  }

  const copyAndOpenGitHubIssue = () => {
    const text = buildReportWithTimestamp()
    const firstLine = message
      .trim()
      .split(/\r?\n/)[0]
      ?.slice(0, 80)
    const title = firstLine ? `[${typeLabel}] ${firstLine}` : `[${typeLabel}] `
    // Keep URL body under ~3,500 chars so browsers/GitHub never reject long URLs;
    // full report (with complete log tail) is copied to clipboard either way.
    const urlBody =
      text.length > 3500
        ? `${text.slice(0, 3400)}\n\n_(Truncated for URL — full report with logs is already copied to your clipboard; press Ctrl+V to replace.)_`
        : text
    const params = new URLSearchParams({
      title,
      body: urlBody,
      labels: activeType.ghLabel,
    })
    openExternalUrl(`${GITHUB_ISSUES_URL}?${params.toString()}`)
    void copyText(text)
      .then(() => {
        flashCopied()
        toast({
          title: 'Opening GitHub Issue',
          description: 'Pre-filled and copied to clipboard as backup.',
        })
      })
      .catch(() => {
        toast({
          title: 'Opening GitHub Issue',
          description: 'Your report has been pre-filled in GitHub.',
        })
      })
  }

  // Portal to <body>: the Tools rail has backdrop-blur, which turns it into a
  // containing block for fixed children — without this the dialog renders
  // scaled/clipped inside the 48px rail.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-black/55 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-feedback-title"
        className="pixelforge-scroll max-h-[88dvh] w-full max-w-[26rem] overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3.5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <p id="pf-feedback-title" className="flex items-center gap-1.5 font-mono text-xs font-semibold text-teal-300">
            <HelpCircle className="h-3.5 w-3.5" aria-hidden /> Help &amp; feedback
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help and feedback"
            className="rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-2.5 flex gap-1" role="group" aria-label="Report type">
          {TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setType(t.id)}
              aria-pressed={type === t.id}
              className={`flex flex-1 items-center justify-center gap-1 rounded border px-1 py-1.5 font-mono text-[10px] transition-colors ${
                type === t.id
                  ? 'border-teal-500/40 bg-teal-500/10 text-teal-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <t.icon className="h-3 w-3" aria-hidden />
              {t.label}
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex items-center justify-between">
          <label htmlFor="pf-feedback-msg" className="font-mono text-[10px] text-zinc-400">
            Message
          </label>
          <span className="font-mono text-[10px] text-zinc-500">
            Discord: <span className="text-teal-400/90">{targetChannel}</span>
          </span>
        </div>
        <textarea
          ref={textareaRef}
          id="pf-feedback-msg"
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={4_000}
          placeholder="What happened? What did you expect? (Steps to reproduce help a lot!)"
          className="mt-1 w-full resize-y rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-teal-500/50 focus:outline-none"
        />

        <label className="mt-2 flex cursor-pointer items-start gap-1.5 text-xs text-zinc-400">
          <input
            type="checkbox"
            checked={withDiag}
            onChange={(e) => setWithDiag(e.target.checked)}
            className="mt-0.5 accent-teal-500"
          />
          <span>
            Attach diagnostics{' '}
            <span className="text-zinc-500">
              ({desktop ? 'desktop' : 'web'} · {project.width}×{project.height} · {project.clips.length}c · tool: {tool})
            </span>
          </span>
        </label>
        {desktop && (
          <label className="mt-1.5 flex cursor-pointer items-start gap-1.5 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={withLogs && !!logTail}
              disabled={!logTail}
              onChange={(e) => setWithLogs(e.target.checked)}
              className="mt-0.5 accent-teal-500"
            />
            <span>
              Attach app logs{' '}
              <span className="text-zinc-500">
                {logsLoading
                  ? '(loading desktop log…)'
                  : logTail
                    ? '(last 200 lines of desktop log)'
                    : '(no log file yet)'}
              </span>
            </span>
          </label>
        )}

        {/* Collapsible report preview so users can verify or manually copy */}
        <div className="mt-2.5 rounded border border-zinc-800/80 bg-zinc-900/40">
          <button
            type="button"
            aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((v) => !v)}
            className="flex w-full items-center justify-between px-2 py-1.5 font-mono text-[10px] text-zinc-400 hover:text-zinc-200"
          >
            <span className="flex items-center gap-1">
              {previewOpen ? <ChevronDown className="h-3 w-3 text-teal-400" /> : <ChevronRight className="h-3 w-3" />}
              Preview report
            </span>
            <span className="text-zinc-500">{previewText.length} chars</span>
          </button>
          {previewOpen && (
            <pre className="pixelforge-scroll max-h-36 select-text overflow-auto border-t border-zinc-800/80 bg-zinc-950/70 p-2 font-mono text-[10px] whitespace-pre-wrap break-words text-zinc-300">
              {previewText}
            </pre>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="sm"
            className="h-8 flex-1 bg-teal-600 text-xs text-white hover:bg-teal-500"
            onClick={copyAndOpenDiscord}
            aria-label={`Copy ${typeLabel} and open Discord`}
          >
            <ExternalLink className="h-3.5 w-3.5" /> Discord
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 flex-1 border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800"
            onClick={copyAndOpenGitHubIssue}
            aria-label={`Open pre-filled GitHub issue for ${typeLabel}`}
          >
            <Github className="h-3.5 w-3.5" /> GitHub Issue
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-300 hover:bg-zinc-800"
            onClick={() => void copyReport()}
            aria-label="Copy report to clipboard"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-teal-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>

        <p className="mt-2 font-mono text-[10px] leading-relaxed text-zinc-500">
          Nothing is uploaded automatically. <span className="text-zinc-400">Discord</span> copies the report for{' '}
          <span className="text-zinc-400">{targetChannel}</span>; <span className="text-zinc-400">GitHub Issue</span>{' '}
          pre-fills a new issue directly. Press <kbd className="rounded bg-zinc-900 px-1 text-zinc-400">Esc</kbd> to close.
        </p>
      </div>
    </div>,
    document.body,
  )
}
