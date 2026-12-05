# NUNASync Communication Protocol

## 1. Signaling Protocol (`v1`)

Defined in [signaling.ts](file:///home/zane/Documents/NUNASync/shared/protocol/signaling.ts).

The signaling service (Cloudflare Worker + `SignalingRoom` Durable Object) only coordinates WebRTC pairing. It never handles movie files or playback control commands.

### HTTP Endpoints

- `GET /health` → `200 { ok: true, service: "nunasync-signaling", protocolVersion: 1 }`
- `POST /sessions` → `201 { code: "XXXX-XXXX", expiresAt: "<ISO-8601>", protocolVersion: 1 }`
  - Generates an 8-character pairing code from a 32-character unambiguous alphabet (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`).
  - Initializes a Durable Object room with a 15-minute idle TTL (extended up to 4 hours while peers are connected, and automatically deleted via Durable Object Alarm on expiry).
- `GET /ws?code=XXXX-XXXX` → Upgrades to WebSocket (`101`) inside the matching `SignalingRoom` Durable Object.
  - Rejects malformed codes (`400`), unknown or expired sessions (`404`), and rooms at capacity (`409`, max 6 participants).

### WebSocket Messages (`v: 1`, max `64 KB`)

- **Server → Client**:
  - `welcome`: `{ v: 1, type: "welcome", code, participantId, peers, expiresAt }`
  - `peer_joined`: `{ v: 1, type: "peer_joined", participantId }`
  - `peer_left`: `{ v: 1, type: "peer_left", participantId }`
  - `sdp_offer` / `sdp_answer` / `ice_candidate`: `{ v: 1, type, from, to, payload }`
  - `pong`: `{ v: 1, type: "pong" }`
  - `error`: `{ v: 1, type: "error", code, message }`
- **Client → Server**:
  - `sdp_offer` / `sdp_answer` / `ice_candidate`: `{ v: 1, type, to, payload }`
  - `ping`: `{ v: 1, type: "ping" }`


---

## 2. Peer-to-Peer DataChannel Protocol (`v1`)

Defined in [p2p.ts](file:///home/zane/Documents/NUNASync/shared/protocol/p2p.ts).

- **Channel**: `RTCDataChannel` labeled `"nunasync-control"` (`ordered: true`).
- **Negotiation Rule**: Newly joined peers initiate offers to existing peers; offer collisions ("glare") are resolved deterministically by comparing `localParticipantId < remoteParticipantId` (polite peer rolls back).
- **Current Messages (`v: 1`)**:
  - `ping`: `{ v: 1, type: "ping", id, sentAtMs }`
  - `pong`: `{ v: 1, type: "pong", id, echoSentAtMs, respondedAtMs }`

- **Synchronization Messages (`v: 1`)**:
  - `playback_command`: `{ v: 1, type: "playback_command", commandId, actorId, lamportClock, action: "play" | "pause" | "seek", targetTimeSec, issuedAtMs }`
  - `playback_state`: `{ v: 1, type: "playback_state", actorId, lamportClock, status, timeSec, lengthSec, sentAtMs }`
  - `media_info`: `{ v: 1, type: "media_info", actorId, fileName, extension, sizeBytes, sampleHash, durationSec }`
  - `sync_snapshot`: `{ v: 1, type: "sync_snapshot", actorId, lamportClock, lastOrder, status, timeSec, sentAtMs }`
