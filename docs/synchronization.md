# Synchronization & Drift Correction

Defined in [syncEngine.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/renderer/src/services/syncEngine.ts) and [playbackSyncCoordinator.ts](file:///home/zane/Documents/NUNASync/apps/desktop/src/renderer/src/services/playbackSyncCoordinator.ts).

---

## 1. Equal Participant Control (Lamport Clocks)

Every connected peer can press **Play**, **Pause**, or **Seek** at any time. To resolve simultaneous commands without a central playback server:

1. Each peer maintains a monotonically increasing `lamportClock`.
2. Every outgoing `playback_command` carries `(commandId, lamportClock, actorId, action, targetTimeSec)`.
3. On receipt:
   - Duplicate `commandId` values are ignored (bounded cache of 500 recent IDs).
   - `lamportClock` advances to `Math.max(localClock, incomingClock) + 1`.
   - Orders are compared via `compareOrders`: `(lamportClock, actorId)` lexicographically. Only strictly newer commands supersede the last applied order, ensuring every peer converges to the exact same state.

---

## 2. Media Compatibility Verification

Implemented in [`computeSampleSha256`](file:///home/zane/Documents/NUNASync/apps/desktop/src/main/services/mediaFileInspector.ts#L31-L65) and [`compareMediaCompatibility`](file:///home/zane/Documents/NUNASync/apps/desktop/src/renderer/src/services/syncEngine.ts#L168-L219):

- Instead of matching unreliable filenames or hashing multi-gigabyte files sequentially, Electron Main hashes `sizeBytes` plus three `64 KB` slices (head, middle, tail) with SHA-256 in milliseconds.
- This distinguishes **exact binary matches** from **different encodings/files** and flags **duration mismatches (> 2s)** once VLC loads the media.

---

## 3. Latency-Compensated Drift Correction (Experimental Thresholds)

- Every `2000ms`, peers broadcast a `playback_state` heartbeat while VLC is active.
- Every `5000ms`, `WebRtcSessionManager` measures `RTCDataChannel` RTT via monotonic `performance.now()` `ping`/`pong`.
- When evaluating drift (`evaluateDriftCorrection`):
  - One peer acts as the deterministic **reference clock** (`lastOrder.actorId` or lexicographically smallest active `participantId`) so two peers never seek toward each other simultaneously.
  - Remote playback time is latency-compensated: `estimatedRefTime = remote.timeSec + (rttMs / 2000)` while playing.
  - **Initial experimental thresholds** (tuned for VLC's integer-second HTTP status reporting):
    - `DRIFT_TOLERANCE_SEC = 1.5` seconds (jitter inside ±1.5s is ignored).
    - `DRIFT_CORRECTION_COOLDOWN_MS = 4000` ms (prevents repeated seek loops).

---

## 4. Echo-Loop Suppression

- **Layer 1 (Ruby `ChangeDetector`)**: suppresses local-change detection for `750ms` (`1500ms` on load) after NUNASync sends an HTTP command to VLC.
- **Layer 2 (Renderer `EchoGuard`)**: suppresses forwarding `onLocalPlaybackEvent` for `1500ms` after applying a remote sync command or auto-drift correction.
