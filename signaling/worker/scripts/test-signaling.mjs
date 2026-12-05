#!/usr/bin/env node
/**
 * Interactive CLI test for verifying NUNASync WebRTC signaling between two terminals or computers.
 *
 * Usage:
 *   Host: node scripts/test-signaling.mjs host http://127.0.0.1:8787
 *   Join: node scripts/test-signaling.mjs join http://<HOST>:8787 <PAIRING_CODE>
 */

const [, , mode, baseUrlArg, codeArg] = process.argv

if (!mode || !baseUrlArg || (mode !== 'host' && mode !== 'join') || (mode === 'join' && !codeArg)) {
  console.error('Usage:')
  console.error('  node scripts/test-signaling.mjs host <http(s)://signaling-url>')
  console.error('  node scripts/test-signaling.mjs join <http(s)://signaling-url> <CODE>')
  process.exit(1)
}

const baseUrl = baseUrlArg.replace(/\/+$/, '')

function toWebSocketUrl(httpUrl, code) {
  const parsed = new URL(httpUrl)
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
  parsed.pathname = '/ws'
  parsed.searchParams.set('code', code)
  return parsed.toString()
}

async function runHost() {
  const res = await fetch(`${baseUrl}/sessions`, { method: 'POST' })
  if (!res.ok) {
    throw new Error(`POST /sessions failed (${res.status}): ${await res.text()}`)
  }

  const session = await res.json()
  console.log(`\nCreated signaling session:`)
  console.log(`  Pairing Code : ${session.code}`)
  console.log(`  Expires At   : ${session.expiresAt}`)
  console.log(`\nRun this on Computer B / Terminal 2:`)
  console.log(`  node scripts/test-signaling.mjs join ${baseUrl} ${session.code}\n`)

  connectSocket(session.code, 'host')
}

function connectSocket(code, role) {
  const wsUrl = toWebSocketUrl(baseUrl, code)
  const ws = new WebSocket(wsUrl)
  let myId = null

  ws.addEventListener('open', () => {
    console.log(`[${role}] WebSocket connected to ${wsUrl}`)
  })

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data))
    console.log(`[${role}] <-`, msg)

    if (msg.type === 'welcome') {
      myId = msg.participantId
      console.log(`[${role}] Assigned participantId=${myId}, existing peers=${JSON.stringify(msg.peers)}`)
    }

    if (role === 'host' && msg.type === 'peer_joined') {
      console.log(`[host] Sending mock sdp_offer + ice_candidate to ${msg.participantId}...`)
      ws.send(
        JSON.stringify({
          v: 1,
          type: 'sdp_offer',
          to: msg.participantId,
          payload: {
            type: 'offer',
            sdp: 'v=0\r\no=- 1001 2 IN IP4 127.0.0.1\r\ns=NUNASyncTestOffer\r\n'
          }
        })
      )
      ws.send(
        JSON.stringify({
          v: 1,
          type: 'ice_candidate',
          to: msg.participantId,
          payload: {
            candidate: 'candidate:1 1 UDP 2122252543 192.0.2.10 50000 typ host',
            sdpMid: '0',
            sdpMLineIndex: 0
          }
        })
      )
    }

    if (role === 'join' && msg.type === 'sdp_offer') {
      console.log(`[join] Received sdp_offer from ${msg.from}; sending mock sdp_answer + ice_candidate...`)
      ws.send(
        JSON.stringify({
          v: 1,
          type: 'sdp_answer',
          to: msg.from,
          payload: {
            type: 'answer',
            sdp: 'v=0\r\no=- 2002 2 IN IP4 127.0.0.1\r\ns=NUNASyncTestAnswer\r\n'
          }
        })
      )
      ws.send(
        JSON.stringify({
          v: 1,
          type: 'ice_candidate',
          to: msg.from,
          payload: {
            candidate: 'candidate:2 1 UDP 2122252543 198.51.100.20 50001 typ srflx',
            sdpMid: '0',
            sdpMLineIndex: 0
          }
        })
      )
    }
  })

  ws.addEventListener('close', (event) => {
    console.log(`[${role}] WebSocket closed (code=${event.code}, reason="${event.reason}")`)
    process.exit(0)
  })

  ws.addEventListener('error', (err) => {
    console.error(`[${role}] WebSocket error:`, err)
    process.exit(1)
  })
}

if (mode === 'host') {
  runHost().catch((err) => {
    console.error(err)
    process.exit(1)
  })
} else {
  connectSocket(codeArg, 'join')
}
