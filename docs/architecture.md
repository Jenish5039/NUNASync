# NUNASync Architecture

NUNASync is a lightweight desktop application for synchronized local movie playback across two or more participants. No movie files or video streams ever traverse the internet.

```mermaid
flowchart LR
  subgraph Desktop["Desktop App (Electron + React + TypeScript)"]
    UI["React Renderer\n(WebRTC + SyncEngine)"] <-->|"contextBridge IPC"| Preload["Preload Bridge"]
    Preload <-->|"Validated IPC"| Main["Main Process\n(Dialogs, Hashing, Agent Manager)"]
  end

  Main <-->|"NDJSON over stdin/stdout\n(no open port)"| Ruby["Ruby Playback Agent\n(pure stdlib)"]
  Ruby <-->|"HTTP Basic Auth\n127.0.0.1:<ephemeral_port>"| VLC["VLC Media Player\n(--extraintf http)"]

  UI <-->|"WSS Signaling\n(SDP + ICE only)"| Worker["Cloudflare Worker +\nSQLite Durable Object"]
  UI <-->|"Direct Encrypted\nRTCDataChannel"| Peer["Remote Peer\nNUNASync"]
```

---

## Component Responsibilities

1. **Electron Main Process (`apps/desktop/src/main/`)**:
   - Owns OS dialogs (`mediaFileService.ts`), fast 3-slice SHA-256 file inspection (`mediaFileInspector.ts`), IPC sender validation (`security.ts`), CSP headers (`main.ts`), and the Ruby agent child process (`agentProcessService.ts`).
2. **Electron Preload (`apps/desktop/src/preload/index.ts`)**:
   - Exposes a narrow capability-based `window.nunaDesktop` API via `contextBridge`.
3. **React Renderer (`apps/desktop/src/renderer/src/`)**:
   - Runs the UI, signaling WebSocket client (`signalingClient.ts`), Chromium WebRTC `RTCPeerConnection` + `RTCDataChannel` (`webrtcManager.ts`), Lamport-clock conflict resolution (`syncEngine.ts`), and drift-correction coordinator (`playbackSyncCoordinator.ts`).
4. **Ruby Playback Agent (`agent/nunasync_agent/`)**:
   - Pure Ruby stdlib process managed over `stdin`/`stdout` NDJSON (`stdio_bridge.rb`).
   - Discovers VLC (`locator.rb`), spawns VLC bound strictly to `127.0.0.1` with a random Basic Auth password (`launcher.rb`), polls `status.json` every `250ms` (`controller.rb`), and detects local VLC clicks (`state.rb`).
5. **Cloudflare Worker + Durable Objects (`signaling/worker/`)**:
   - Generates temporary `XXXX-XXXX` pairing codes (`pairingCode.ts`), validates JSON envelopes (`validation.ts`), relays SDP/ICE via WebSocket Hibernation (`signalingRoom.ts`), and auto-expires rooms via Durable Object Alarms.
