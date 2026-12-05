import {
  SIGNALING_PROTOCOL_VERSION,
  normalizePairingCode
} from '../../../shared/protocol/signaling'
import { generatePairingCode } from './pairingCode'
import { SignalingRoom } from './signalingRoom'

export { SignalingRoom }

export interface Env {
  SIGNALING_ROOM: DurableObjectNamespace<SignalingRoom>
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/health') {
      return withCors(
        Response.json({
          ok: true,
          service: 'nunasync-signaling',
          protocolVersion: SIGNALING_PROTOCOL_VERSION
        })
      )
    }

    if (request.method === 'POST' && url.pathname === '/sessions') {
      return withCors(await handleCreateSession(env))
    }

    if (request.method === 'GET' && url.pathname === '/ws') {
      return handleWebSocketConnect(request, url, env)
    }

    return withCors(Response.json({ error: 'Not found' }, { status: 404 }))
  }
}

async function handleCreateSession(env: Env): Promise<Response> {
  const maxAttempts = 5
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const code = generatePairingCode()
    const id = env.SIGNALING_ROOM.idFromName(code)
    const stub = env.SIGNALING_ROOM.get(id)

    const initResponse = await stub.fetch('https://signaling-room/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    })

    if (initResponse.status === 409) {
      continue
    }

    return initResponse
  }

  return Response.json(
    { error: 'Unable to allocate unique pairing code; please retry' },
    { status: 503 }
  )
}

async function handleWebSocketConnect(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const rawCode = url.searchParams.get('code') ?? ''
  const code = normalizePairingCode(rawCode)
  if (!code) {
    return withCors(
      Response.json(
        { error: 'Invalid pairing code format. Expected 8 characters like K7M9-P3TX.' },
        { status: 400 }
      )
    )
  }

  const id = env.SIGNALING_ROOM.idFromName(code)
  const stub = env.SIGNALING_ROOM.get(id)

  const doUrl = new URL('https://signaling-room/ws')
  const response = await stub.fetch(doUrl.toString(), request)

  // WebSocket 101 responses cannot have headers mutated in Workers runtime.
  if (response.status === 101) {
    return response
  }
  return withCors(response)
}
