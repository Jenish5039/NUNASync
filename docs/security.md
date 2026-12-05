# NUNASync Security Architecture

1. **Electron Renderer Isolation** ([main.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/main/main.ts)):
   - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
   - `setWindowOpenHandler(() => ({ action: 'deny' }))` and `will-navigate` origin checks.
   - Strict `Content-Security-Policy` headers (`script-src 'self'` in production).

2. **Controlled Preload & Sender Validation** ([index.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/preload/index.ts), [security.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/main/ipc/security.ts)):
   - Only narrow domain methods are exposed on `window.nunaDesktop`; raw `ipcRenderer` is never exposed.
   - Every `ipcMain.handle` verifies `event.senderFrame.url` via `assertTrustedSender`.

3. **Authorized File Paths** ([mediaFileService.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/main/services/mediaFileService.ts), [playbackIpc.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/main/ipc/playbackIpc.ts)):
   - Launching VLC uses `getLastAuthorizedMoviePath()` stored inside Main from the native OS file dialog—React never sends arbitrary filesystem paths to execute.

4. **Local Agent & VLC Isolation** ([agentProcessService.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/main/services/agentProcessService.ts), [launcher.rb](file:///home/zane/Documents/NUNASync/agent/nunasync_agent/lib/vlc/launcher.rb), [http_client.rb](file:///home/zane/Documents/NUNASync/agent/nunasync_agent/lib/vlc/http_client.rb)):
   - Electron ↔ Ruby communicates solely via NDJSON over `stdin`/`stdout` pipes (no extra open TCP port).
   - Ruby ↔ VLC binds strictly to `127.0.0.1:<ephemeral_port>` with a per-session random `SecureRandom.hex(16)` password over HTTP Basic Auth (never exposed to the internet or React).

5. **Signaling & P2P Message Validation** ([validation.ts](file:///home/zane/Documents/NUNASync/signaling/worker/src/validation.ts), [p2p.ts](file:///home/zane/Documents/NUNASync/shared/protocol/p2p.ts)):
   - Signaling enforces a `64 KB` payload limit and strict `v: 1` schema checks.
   - All incoming `RTCDataChannel` messages pass through `parseP2PMessage` before reaching playback logic.
