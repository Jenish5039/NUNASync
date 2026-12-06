# NUNASync — Learning Notes

This file tracks the concepts, architecture decisions, and mental models learned while building NUNASync.

---

## Milestone 1 — Linux Desktop Application Foundation

### 1. Electron Process Model
- **Main process (`apps/desktop/src/main/main.ts`)**: Runs in Node.js. Owns the application lifecycle, creates `BrowserWindow` instances, and handles OS-level operations. There is only one main process.
- **Renderer process (`apps/desktop/src/renderer/`)**: Runs inside Chromium. Renders the React UI. Does **not** have direct Node.js or filesystem access.
- **Preload script (`apps/desktop/src/preload/index.ts`)**: Runs in an isolated bridge context before the renderer page loads. Uses `contextBridge.exposeInMainWorld` to expose a narrow, explicit API to `window`.

### 2. Security Hardening Flags on `BrowserWindow`
- `contextIsolation: true`: Keeps the preload script's JavaScript execution context separate from the renderer's `window` object so untrusted page code cannot tamper with Electron internals.
- `nodeIntegration: false`: Ensures `require` and Node.js globals (`process`, `fs`, `child_process`) are unavailable inside the React renderer.
- `sandbox: true`: Enables Chromium's OS-level process sandbox for the renderer process.
- `setWindowOpenHandler(() => ({ action: 'deny' }))`: Prevents unexpected popup windows or external URLs from spawning inside the app.

### 3. Why Three TypeScript Configs (`tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`)
- Main & preload code compile against Node/Electron types (`tsconfig.node.json`) without DOM globals.
- Renderer code compiles against DOM & React types (`tsconfig.web.json`) without `@types/node`, catching accidental Node imports in React at compile time.

### 4. My Notes & Reflections
<!-- Add your own summary in your own words after running Milestone 1 -->
- **Why does Electron separate Main and Renderer?**
  - For security resons like untrusted page code should not enter the main source code
- **What happens if `contextIsolation` is turned off?**
  - Dont know bro


---

## Milestone 2 — Secure Electron Communication & Movie File Picker

### 1. Request/Response IPC (`invoke` / `handle`)
- **Renderer** calls `window.nunaDesktop.selectMovieFile()` (returns a `Promise`).
- **Preload** forwards that specific capability via `ipcRenderer.invoke(IPC_CHANNELS.SELECT_MOVIE_FILE)`.
- **Main** handles `ipcMain.handle(IPC_CHANNELS.SELECT_MOVIE_FILE, ...)` asynchronously, opens `dialog.showOpenDialog`, inspects the chosen file with `fs/promises.stat`, and returns structured metadata.

### 2. Defense-in-Depth IPC Rules
- **No generic IPC bridge**: Never expose `ipcRenderer.invoke(channel, ...args)` directly to `window`. Expose named domain methods instead.
- **Sender validation (`assertTrustedSender`)**: Every `ipcMain.handle` checks `event.senderFrame.url` so only our own app frame can trigger OS dialogs.
- **Path authorization**: Main remembers the user-selected path from the native OS dialog (`lastAuthorizedMoviePath`) rather than accepting arbitrary file paths sent by the renderer.

### 3. My Notes & Reflections (Milestone 2)
- **Why shouldn't the Preload script expose `ipcRenderer` directly?**
  - Because Unwanted Script should not access it
- **Why do we check `event.senderFrame` inside `ipcMain.handle`?**
  - For security resons like only our computer should acces the file picker or any dialogue box


---

## Milestone 3 — VLC & Local Ruby Agent

### 1. Why NDJSON Over `stdin` / `stdout` Between Electron & Ruby
- Electron Main spawns `ruby bin/nunasync-agent` via `child_process.spawn`.
- Commands and events flow as single-line JSON (`\n`-delimited) over OS pipes (`stdin`/`stdout`), so no extra local TCP port is exposed.
- When Electron exits, closing `stdin` gives Ruby EOF, ensuring Ruby shuts down VLC cleanly.

### 2. VLC Localhost HTTP Control Interface
- Ruby spawns VLC with `--extraintf http --http-host 127.0.0.1 --http-port <free_port> --http-password <random_hex> --start-paused`.
- HTTP Basic Auth uses an **empty username** and the per-launch random password.
- Always prefer idempotent commands (`pl_forceresume`, `pl_forcepause`) instead of toggling `pl_pause` so duplicate sync commands never invert state.

### 3. Local Change Detection & Suppression Windows
- Ruby polls `/requests/status.json` every `250ms` and detects when the user clicks Pause or scrubs inside VLC's own UI.
- When the agent itself sends `play`/`pause`/`seek`, `ChangeDetector#suppress_for` ignores changes during that short transition window to prevent false "local change" echoes.

### 4. My Notes & Reflections (Milestone 3)
- **Why do we redirect VLC's `stdout` and `stderr` to `File::NULL` when Ruby spawns it?**
  - because not to expose any tcp ports
- **Why are `pl_forceresume` and `pl_forcepause` safer than `pl_pause`?**
  - For secuity


---

## Milestone 4 — Lightweight WebRTC Signaling Service

### 1. Why Signaling Exists (SDP & ICE)
- Peers behind home NATs cannot reach each other directly until they exchange **SDP** (session capabilities/fingerprints) and **ICE candidates** (reachable IP:port paths found via STUN/TURN).
- Once the WebRTC `RTCDataChannel` connects, the signaling server is no longer in the playback loop.

### 2. Why Cloudflare Workers + SQLite Durable Objects
- Regular Workers are stateless; a **Durable Object** keyed by pairing code (`idFromName(code)`) guarantees all peers for a session land in the **same single-threaded stateful instance**.
- **WebSocket Hibernation (`acceptWebSocket` + `serializeAttachment`)** keeps sockets open without paying active compute duration while idle.
- **Alarms (`setAlarm`)** expire and purge unused/stale sessions automatically.

### 3. Hosting, Limits & TURN Reality
- Signaling requires an internet-accessible server (`wrangler dev` locally for free; Cloudflare Workers Free Tier includes SQLite Durable Objects with daily request/GB-s limits, and Workers Paid is $5/month).
- **STUN** is free, while **TURN** relays traffic when strict NATs/firewalls block direct P2P (must never promise 100% direct P2P connectivity).

### 4. My Notes & Reflections (Milestone 4)
- **Why couldn't we build the signaling room using only a stateless Cloudflare Worker without Durable Objects?**
  - _Your answer here..._
- **Why do we enforce a 64 KB limit and strict JSON schema inside `SignalingRoom`?**
  - _Your answer here..._


---

## Milestone 5 — WebRTC Peer-to-Peer Connection

### 1. Where WebRTC Lives
- `RTCPeerConnection` and `RTCDataChannel` run natively inside Chromium (the **Renderer process**), keeping Node.js/OS privileges isolated in Main.
- `connect-src` in Electron's CSP (`main.ts`) permits `fetch` and `WebSocket` connections to the signaling Worker while keeping `script-src` strict.

### 2. Key Reliability Mechanics
- **ICE Candidate Buffering**: Incoming `ice_candidate` messages arriving before `setRemoteDescription` completes are queued in `pendingCandidates` and flushed afterward.
- **Perfect Negotiation Tie-Breaker**: `isPolitePeer(localId, remoteId)` breaks simultaneous offer collisions deterministically.
- **STUN & TURN Diagnostics**: Inspecting `onicecandidate` types (`host`, `srflx`, `relay`) and `pc.getStats()` selected candidate pairs verifies whether peers connected directly or via a TURN relay.

### 3. My Notes & Reflections (Milestone 5)
- **Why do we buffer incoming ICE candidates until `setRemoteDescription` finishes?**
  - _Your answer here..._
- **What happens to an open `RTCDataChannel` if the signaling WebSocket closes after pairing?**
  - _Your answer here..._


---

## Milestones 6, 7 & 8 — Synchronization, Drift Correction & Linux Packaging

### 1. Lamport Clocks & Deterministic Conflict Resolution
- Simultaneous Play/Pause/Seek commands on P2P connections arrive in different orders on different peers.
- Using `(lamportClock, actorId)` total ordering + `commandId` deduplication guarantees both peers converge on the exact same playback state without needing a central arbitration server.

### 2. Fast Media Compatibility Verification
- Hashing `sizeBytes` + three `64 KB` chunks (start, middle, end) with SHA-256 verifies identical multi-gigabyte video files in milliseconds.
- Separate from perceptual/audio fingerprinting for *different encodings* of the same movie, which is intentionally deferred past the MVP.

### 3. Drift Correction & Echo Suppression
- Periodic `playback_state` heartbeats (`2s`) + RTT-compensated comparisons (`timeSec + rttMs / 2000`) correct real drift (`> 1.5s`) with a `4s` cooldown and a single deterministic reference peer to avoid ping-pong seeks.
- Two-layer echo suppression (`ChangeDetector#suppress_for` in Ruby + `EchoGuard` in Renderer) prevents remote commands from re-triggering local broadcasts.

### 4. Linux Deployment Packaging (`electron-builder`)
- `apps/desktop/electron-builder.yml` bundles Electron + React (`out/`) into an ASAR archive and copies `agent/nunasync_agent/` into `resources/agent/nunasync_agent/` (`extraResources`).
- Target formats: Linux `AppImage` and `tar.gz`.

### 5. Final Interview Preparation Prompts
- **How does NUNASync resolve two users clicking Pause and Seek at the exact same millisecond without a central server?**
- **Why do we designate one deterministic reference peer for drift correction instead of having both peers seek toward each other?**
- **Why did we hash three `64 KB` file slices instead of running a full SHA-256 over the entire movie?**
- **Trace the full path of a Play click from Peer A's keyboard/VLC window all the way to Peer B's VLC player.**


---

## v0.3.0 Architecture — Native External VLC + Bidirectional Sync

### 1. Why Native External VLC Over Embedded X11 Sub-Windows
- Embedding `libvlc` inside Electron via X11 sub-windows forces XWayland on Wayland compositors and introduces driver/compositor edge cases (GLX crashes, overlay z-order conflicts).
- Running VLC in its own native window over localhost HTTP (`127.0.0.1`) gives full GPU acceleration, native Wayland/X11/Windows/macOS rendering, and zero windowing glitches—while `150ms` polling in `Controller` mirrors direct VLC clicks (`Play`, `Pause`, `Seek`) immediately to connected peers.

### 2. Cross-Distro `afterPack` Optimization
- Pruning 54 unused Chromium `locales/*.pak` (`42 MB → 496 KB`), excluding already-bundled `node_modules` from `app.asar`, and setting `compression: maximum` keeps the AppImage at `~77 MB`.
- Wrapping the Linux binary to auto-detect Ubuntu AppArmor userns restrictions (`--no-sandbox` fallback) ensures smooth launch across Fedora, Ubuntu, Debian, and Arch.
