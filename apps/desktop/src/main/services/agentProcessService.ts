import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface, type Interface } from 'node:readline'
import { app } from 'electron'
import type { LocalPlaybackEvent, PlaybackStateSnapshot, ViewportBounds } from '../../shared/ipc'
import {
  createIdlePlaybackSnapshot,
  encodeAgentCommand,
  normalizePlaybackState,
  parseAgentMessage,
  parseLocalPlaybackEvent,
  type AgentEventMessage
} from './agentCodec'

interface PendingCommand {
  resolve: (data: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

type StateListener = (snapshot: PlaybackStateSnapshot) => void
type LocalEventListener = (event: LocalPlaybackEvent) => void

/**
 * Manages the local Ruby playback-control agent child process over NDJSON stdin/stdout.
 */
class AgentProcessService {
  private child: ChildProcessWithoutNullStreams | null = null
  private stdoutReader: Interface | null = null
  private pending = new Map<string, PendingCommand>()
  private listeners = new Set<StateListener>()
  private localEventListeners = new Set<LocalEventListener>()
  private snapshot: PlaybackStateSnapshot = createIdlePlaybackSnapshot()
  private recentStderr: string[] = []
  private shuttingDown = false

  getSnapshot(): PlaybackStateSnapshot {
    return this.snapshot
  }

  onStateChange(listener: StateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onLocalEvent(listener: LocalEventListener): () => void {
    this.localEventListeners.add(listener)
    return () => {
      this.localEventListeners.delete(listener)
    }
  }

  async launchMovie(
    filePath: string,
    options?: { embedWindowId?: number; viewport?: ViewportBounds }
  ): Promise<PlaybackStateSnapshot> {
    await this.ensureStarted()
    const payload: Record<string, unknown> = { file_path: filePath }
    if (options?.embedWindowId && options.embedWindowId > 1) {
      payload.embed_window_id = options.embedWindowId
    }
    if (options?.viewport) {
      payload.viewport = options.viewport
    }
    const data = await this.sendCommand('load_movie', payload, 12_000)
    return this.applyRawState(data)
  }

  async setViewport(viewport: ViewportBounds): Promise<void> {
    if (!this.child || !this.snapshot.vlcRunning || !this.snapshot.embedded) {
      return
    }
    await this.sendCommand('set_viewport', { ...viewport }, 2_000).catch(() => undefined)
  }

  async setVolume(volume: number): Promise<PlaybackStateSnapshot> {
    await this.ensureStarted()
    const data = await this.sendCommand('set_volume', { volume })
    return this.applyRawState(data)
  }

  async setMuted(muted: boolean): Promise<PlaybackStateSnapshot> {
    await this.ensureStarted()
    const data = await this.sendCommand('set_mute', { muted })
    return this.applyRawState(data)
  }

  async play(): Promise<PlaybackStateSnapshot> {
    await this.ensureStarted()
    const data = await this.sendCommand('play')
    return this.applyRawState(data)
  }

  async pause(): Promise<PlaybackStateSnapshot> {
    await this.ensureStarted()
    const data = await this.sendCommand('pause')
    return this.applyRawState(data)
  }

  async seek(seconds: number): Promise<PlaybackStateSnapshot> {
    await this.ensureStarted()
    const data = await this.sendCommand('seek', { seconds })
    return this.applyRawState(data)
  }

  async stop(): Promise<PlaybackStateSnapshot> {
    if (!this.child) {
      return this.snapshot
    }
    const data = await this.sendCommand('stop')
    return this.applyRawState(data)
  }

  async shutdown(): Promise<void> {
    if (!this.child) {
      return
    }
    this.shuttingDown = true

    try {
      await this.sendCommand('shutdown', undefined, 2_000)
    } catch {
      // Fall through to process termination if agent did not answer cleanly.
    }

    if (this.child && !this.child.killed) {
      this.child.kill('SIGTERM')
    }
    this.cleanupProcess(null)
  }

  private async ensureStarted(): Promise<void> {
    if (this.child && !this.child.killed) {
      return
    }

    this.shuttingDown = false
    this.recentStderr = []

    const agentScript = this.resolveAgentScriptPath()
    if (!existsSync(agentScript)) {
      throw new Error(`Ruby agent entrypoint not found at ${agentScript}`)
    }

    const rubyBinary = process.env['NUNASYNC_RUBY_PATH'] || 'ruby'
    const child = spawn(rubyBinary, [agentScript], {
      stdio: ['pipe', 'pipe', 'pipe']
    })

    this.child = child
    this.stdoutReader = createInterface({ input: child.stdout })
    this.stdoutReader.on('line', (line) => this.handleStdoutLine(line))

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim()
      if (text) {
        this.recentStderr.push(text)
        if (this.recentStderr.length > 10) {
          this.recentStderr.shift()
        }
      }
    })

    child.on('error', (error) => {
      const friendly =
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? 'Ruby executable was not found. Install Ruby (`sudo dnf install ruby`) and restart NUNASync.'
          : `Failed to start Ruby agent: ${error.message}`
      this.cleanupProcess(friendly)
    })

    child.on('exit', (code, signal) => {
      if (this.shuttingDown) {
        this.cleanupProcess(null)
        return
      }
      const stderrSummary = this.recentStderr.join(' | ')
      const reason = `Ruby agent exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'})${stderrSummary ? `: ${stderrSummary}` : ''}`
      this.cleanupProcess(reason)
    })

    await this.sendCommand('ping', undefined, 4_000)
    this.updateSnapshot({
      ...this.snapshot,
      agentConnected: true,
      error: null
    })
  }

  private resolveAgentScriptPath(): string {
    const envOverride = process.env['NUNASYNC_AGENT_PATH']
    if (envOverride) {
      return envOverride
    }

    if (app.isPackaged) {
      return resolve(process.resourcesPath, 'agent/nunasync_agent/bin/nunasync-agent')
    }

    return resolve(app.getAppPath(), '../../agent/nunasync_agent/bin/nunasync-agent')
  }

  private sendCommand(
    type: string,
    payload?: Record<string, unknown>,
    timeoutMs = 5_000
  ): Promise<Record<string, unknown>> {
    const child = this.child
    if (!child || !child.stdin.writable) {
      return Promise.reject(new Error('Ruby agent process is not running'))
    }

    const id = randomUUID()
    const encoded = encodeAgentCommand(id, type, payload)

    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectPromise(new Error(`Timed out waiting for Ruby agent command "${type}"`))
      }, timeoutMs)

      this.pending.set(id, {
        resolve: resolvePromise,
        reject: rejectPromise,
        timer
      })

      child.stdin.write(encoded, (err) => {
        if (err) {
          clearTimeout(timer)
          this.pending.delete(id)
          rejectPromise(err)
        }
      })
    })
  }

  private handleStdoutLine(line: string): void {
    const message = parseAgentMessage(line)
    if (!message) {
      return
    }

    if (message.kind === 'response') {
      const entry = this.pending.get(message.id)
      if (!entry) {
        return
      }
      clearTimeout(entry.timer)
      this.pending.delete(message.id)

      if (message.ok) {
        entry.resolve(message.data ?? {})
      } else {
        entry.reject(new Error(message.error || 'Ruby agent command failed'))
      }
      return
    }

    this.handleAgentEvent(message)
  }

  private handleAgentEvent(message: AgentEventMessage): void {
    const data = message.data ?? {}
    switch (message.event) {
      case 'playback_state':
        this.applyRawState(data)
        break
      case 'local_change': {
        const localEvent = parseLocalPlaybackEvent(data)
        if (localEvent) {
          this.updateSnapshot({
            ...this.snapshot,
            lastLocalEvent: localEvent
          })
          for (const listener of this.localEventListeners) {
            listener(localEvent)
          }
        }
        break
      }
      case 'vlc_exited':
        this.updateSnapshot({
          ...createIdlePlaybackSnapshot(),
          agentConnected: true
        })
        break
      case 'error':
        if (typeof data.message === 'string') {
          this.updateSnapshot({
            ...this.snapshot,
            error: data.message
          })
        }
        break
    }
  }

  private applyRawState(raw: Record<string, unknown>): PlaybackStateSnapshot {
    const next = normalizePlaybackState(raw, this.snapshot)
    this.updateSnapshot(next)
    return next
  }

  private updateSnapshot(next: PlaybackStateSnapshot): void {
    this.snapshot = next
    for (const listener of this.listeners) {
      listener(next)
    }
  }

  private cleanupProcess(errorMessage: string | null): void {
    this.stdoutReader?.close()
    this.stdoutReader = null
    this.child = null

    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer)
      entry.reject(new Error(errorMessage || 'Ruby agent stopped'))
      this.pending.delete(id)
    }

    this.updateSnapshot(createIdlePlaybackSnapshot(errorMessage))
  }
}

export const agentProcessService = new AgentProcessService()
