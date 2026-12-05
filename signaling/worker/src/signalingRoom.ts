import { DurableObject } from 'cloudflare:workers'
import {
  SIGNALING_PROTOCOL_VERSION,
  type ServerToClientSignalingMessage
} from '../../../shared/protocol/signaling'
import { generateParticipantId } from './pairingCode'
import { parseClientSignalingMessage } from './validation'

interface SessionMetadata {
  code: string
  createdAt: number
  expiresAt: number
}

interface SocketAttachment {
  participantId: string
}

const SESSION_STORAGE_KEY = 'session'
const IDLE_TTL_MS = 15 * 60 * 1000 // 15 minutes before anyone joins
const ACTIVE_TTL_MS = 4 * 60 * 60 * 1000 // 4 hours max active session window
const EMPTY_GRACE_MS = 5 * 60 * 1000 // 5 minutes after last peer disconnects
const MAX_PARTICIPANTS = 6

/**
 * Stateful per-session room backed by a Cloudflare Durable Object with WebSocket Hibernation.
 */
export class SignalingRoom extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'POST' && url.pathname === '/init') {
      return this.handleInit(request)
    }

    if (request.method === 'GET' && url.pathname === '/ws') {
      return this.handleWebSocketUpgrade(request)
    }

    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const session = await this.getValidSession()
    if (!session) {
      this.sendJson(ws, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'error',
        code: 'SESSION_EXPIRED',
        message: 'Signaling session has expired'
      })
      ws.close(1000, 'Session expired')
      return
    }

    const sender = this.getAttachment(ws)
    if (!sender) {
      ws.close(1008, 'Missing participant identity')
      return
    }

    const parsed = parseClientSignalingMessage(message)
    if (!parsed.ok) {
      this.sendJson(ws, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'error',
        code: parsed.code,
        message: parsed.error
      })
      return
    }

    const msg = parsed.message
    if (msg.type === 'ping') {
      this.sendJson(ws, { v: SIGNALING_PROTOCOL_VERSION, type: 'pong' })
      return
    }

    if (msg.to === sender.participantId) {
      this.sendJson(ws, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'error',
        code: 'INVALID_TARGET',
        message: 'Cannot send signaling message to yourself'
      })
      return
    }

    const targetSocket = this.findSocketByParticipantId(msg.to)
    if (!targetSocket) {
      this.sendJson(ws, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'error',
        code: 'PEER_NOT_FOUND',
        message: `Participant "${msg.to}" is not connected`
      })
      return
    }

    if (msg.type === 'sdp_offer') {
      this.sendJson(targetSocket, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'sdp_offer',
        from: sender.participantId,
        to: msg.to,
        payload: msg.payload
      })
    } else if (msg.type === 'sdp_answer') {
      this.sendJson(targetSocket, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'sdp_answer',
        from: sender.participantId,
        to: msg.to,
        payload: msg.payload
      })
    } else if (msg.type === 'ice_candidate') {
      this.sendJson(targetSocket, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'ice_candidate',
        from: sender.participantId,
        to: msg.to,
        payload: msg.payload
      })
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleDisconnect(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleDisconnect(ws)
  }

  async alarm(): Promise<void> {
    const session = await this.ctx.storage.get<SessionMetadata>(SESSION_STORAGE_KEY)
    const now = Date.now()
    if (session && now < session.expiresAt) {
      await this.ctx.storage.setAlarm(session.expiresAt)
      return
    }

    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(1000, 'Session expired')
      } catch {
        // Ignore already-closed sockets during cleanup.
      }
    }

    await this.ctx.storage.deleteAll()
  }

  private async handleInit(request: Request): Promise<Response> {
    const existing = await this.getValidSession()
    if (existing) {
      return Response.json({ error: 'Pairing code collision' }, { status: 409 })
    }

    const body = (await request.json().catch(() => null)) as { code?: unknown } | null
    if (!body || typeof body.code !== 'string') {
      return Response.json({ error: 'Missing pairing code' }, { status: 400 })
    }

    const now = Date.now()
    const session: SessionMetadata = {
      code: body.code,
      createdAt: now,
      expiresAt: now + IDLE_TTL_MS
    }

    await this.ctx.storage.put(SESSION_STORAGE_KEY, session)
    await this.ctx.storage.setAlarm(session.expiresAt)

    return Response.json(
      {
        code: session.code,
        expiresAt: new Date(session.expiresAt).toISOString(),
        protocolVersion: SIGNALING_PROTOCOL_VERSION
      },
      { status: 201 }
    )
  }

  private async handleWebSocketUpgrade(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return Response.json({ error: 'Expected WebSocket upgrade' }, { status: 426 })
    }

    const session = await this.getValidSession()
    if (!session) {
      return Response.json({ error: 'Session not found or expired' }, { status: 404 })
    }

    const existingSockets = this.ctx.getWebSockets()
    if (existingSockets.length >= MAX_PARTICIPANTS) {
      return Response.json({ error: 'Session room is full' }, { status: 409 })
    }

    const existingPeers = existingSockets
      .map((sock) => this.getAttachment(sock)?.participantId)
      .filter((id): id is string => Boolean(id))

    const participantId = generateParticipantId()
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)

    server.serializeAttachment({ participantId } satisfies SocketAttachment)
    this.ctx.acceptWebSocket(server)

    // Extend active session window once peers connect.
    const nextExpiry = Math.min(session.createdAt + ACTIVE_TTL_MS, Date.now() + ACTIVE_TTL_MS)
    if (nextExpiry > session.expiresAt) {
      session.expiresAt = nextExpiry
      await this.ctx.storage.put(SESSION_STORAGE_KEY, session)
      await this.ctx.storage.setAlarm(session.expiresAt)
    }

    this.sendJson(server, {
      v: SIGNALING_PROTOCOL_VERSION,
      type: 'welcome',
      code: session.code,
      participantId,
      peers: existingPeers,
      expiresAt: new Date(session.expiresAt).toISOString()
    })

    for (const peerSocket of existingSockets) {
      this.sendJson(peerSocket, {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'peer_joined',
        participantId
      })
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    const attachment = this.getAttachment(ws)
    const remaining = this.ctx.getWebSockets().filter((sock) => sock !== ws)

    if (attachment) {
      for (const peerSocket of remaining) {
        this.sendJson(peerSocket, {
          v: SIGNALING_PROTOCOL_VERSION,
          type: 'peer_left',
          participantId: attachment.participantId
        })
      }
    }

    if (remaining.length === 0) {
      const session = await this.getValidSession()
      if (session) {
        session.expiresAt = Math.min(session.expiresAt, Date.now() + EMPTY_GRACE_MS)
        await this.ctx.storage.put(SESSION_STORAGE_KEY, session)
        await this.ctx.storage.setAlarm(session.expiresAt)
      }
    }
  }

  private async getValidSession(): Promise<SessionMetadata | null> {
    const session = await this.ctx.storage.get<SessionMetadata>(SESSION_STORAGE_KEY)
    if (!session) {
      return null
    }
    if (Date.now() >= session.expiresAt) {
      await this.ctx.storage.deleteAll()
      return null
    }
    return session
  }

  private getAttachment(ws: WebSocket): SocketAttachment | null {
    const raw = ws.deserializeAttachment() as SocketAttachment | null
    return raw && typeof raw.participantId === 'string' ? raw : null
  }

  private findSocketByParticipantId(participantId: string): WebSocket | null {
    for (const sock of this.ctx.getWebSockets()) {
      if (this.getAttachment(sock)?.participantId === participantId) {
        return sock
      }
    }
    return null
  }

  private sendJson(ws: WebSocket, payload: ServerToClientSignalingMessage): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // Ignore send errors on closing sockets.
    }
  }
}
