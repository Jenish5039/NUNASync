import {
  SIGNALING_PROTOCOL_VERSION,
  type ClientToServerSignalingMessage,
  type CreateSessionResponse,
  type ServerToClientSignalingMessage
} from '../../../../../../shared/protocol/signaling'
import { toWebSocketSignalingUrl } from './webrtcHelpers'

export async function createSignalingSession(baseUrl: string): Promise<CreateSessionResponse> {
  const normalizedBase = baseUrl.trim().replace(/\/+$/, '')
  const response = await fetch(`${normalizedBase}/sessions`, {
    method: 'POST'
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Failed to create session (${response.status}): ${body || response.statusText}`)
  }

  return (await response.json()) as CreateSessionResponse
}

export interface SignalingClientCallbacks {
  onMessage: (message: ServerToClientSignalingMessage) => void
  onClose: (reason: string) => void
  onError: (message: string) => void
}

/**
 * Lightweight browser WebSocket client for NUNASync's v1 signaling service.
 */
export class SignalingClient {
  private ws: WebSocket | null = null
  private keepAliveTimer: number | null = null

  connect(baseUrl: string, code: string, callbacks: SignalingClientCallbacks): void {
    this.close()

    const wsUrl = toWebSocketSignalingUrl(baseUrl, code)
    const ws = new WebSocket(wsUrl)
    this.ws = ws

    ws.addEventListener('open', () => {
      this.keepAliveTimer = window.setInterval(() => {
        this.send({ v: SIGNALING_PROTOCOL_VERSION, type: 'ping' })
      }, 30_000)
    })

    ws.addEventListener('message', (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as ServerToClientSignalingMessage
        if (parsed && parsed.v === SIGNALING_PROTOCOL_VERSION && typeof parsed.type === 'string') {
          callbacks.onMessage(parsed)
        }
      } catch {
        callbacks.onError('Received malformed message from signaling server.')
      }
    })

    ws.addEventListener('close', (event) => {
      this.clearKeepAlive()
      this.ws = null
      callbacks.onClose(event.reason || `Closed (${event.code})`)
    })

    ws.addEventListener('error', () => {
      callbacks.onError('WebSocket connection to signaling server failed.')
    })
  }

  send(message: ClientToServerSignalingMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return
    }
    this.ws.send(JSON.stringify(message))
  }

  close(): void {
    this.clearKeepAlive()
    if (this.ws) {
      const socket = this.ws
      this.ws = null
      socket.close(1000, 'Client disconnected')
    }
  }

  private clearKeepAlive(): void {
    if (this.keepAliveTimer !== null) {
      window.clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
  }
}
