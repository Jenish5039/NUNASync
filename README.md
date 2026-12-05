# NUNASync

**NUNASync** is a lightweight desktop application that lets two or more people in different locations watch their own local copies of a movie in synchronization over WebRTC—without streaming or uploading video files.

---

## Features

- **Simple Pairing Codes**: Create or join a temporary session with an 8-character code (`XXXX-XXXX`) via a lightweight Cloudflare Workers + Durable Objects signaling service.
- **Peer-to-Peer Control (`RTCDataChannel`)**: Every participant has equal Play, Pause, and Seek control using Lamport-clock deterministic conflict resolution.
- **Automatic Drift Correction**: Periodic state heartbeats + RTT latency compensation detect and correct playback drift without seek loops.
- **Fast Media Verification**: Verifies local file compatibility in milliseconds using exact size + sampled head/mid/tail SHA-256 chunk hashes (plus VLC duration checks).
- **Local VLC Engine**: Controls your local VLC Media Player through an isolated pure-Ruby agent bound strictly to `127.0.0.1` HTTP Basic Auth.

---

## Repository Structure

```text
NUNASync/
├── apps/desktop/        # Electron + React + TypeScript desktop app
├── agent/nunasync_agent/# Pure-Ruby VLC control agent (stdin/stdout NDJSON)
├── signaling/worker/    # Cloudflare Worker + SQLite Durable Object signaling
├── shared/protocol/     # Versioned v1 signaling & P2P DataChannel schemas
└── docs/                # Architecture, security, protocol, & learning notes
```

---

## Prerequisites (Linux)

- **Node.js** `v22+` and `npm`
- **Ruby** `3.x / 4.x` (uses stdlib only; no extra gems required)
- **VLC Media Player** (`vlc` on `PATH` or `/usr/bin/vlc`)

---

## Local Development

### 1. Start the Signaling Worker
```bash
cd signaling/worker
npm install
npm run dev
```

### 2. Start the Desktop App
```bash
cd apps/desktop
npm install
npm run dev
```
*(Optional single-PC dual-window test: run `npm run dev:peer2` in another terminal.)*

---

## Deployment Guide

### 1. Deploy Signaling Service (Cloudflare Workers)
```bash
cd signaling/worker
npx wrangler login
npm run deploy
```
Copy your deployed URL (e.g. `https://nunasync-signaling.<subdomain>.workers.dev`).

### 2. Configure & Package Desktop Release (Linux)
Set your deployed signaling URL (see `apps/desktop/.env.example`):
```bash
cd apps/desktop
VITE_NUNASYNC_SIGNALING_URL=https://nunasync-signaling.<your-subdomain>.workers.dev npm run package:linux
```
Packaged Linux artifacts (`AppImage` and `.tar.gz`) are written to `apps/desktop/dist/`.

*(Note: End users still need VLC and Ruby installed on Linux unless bundled separately; see [cross-platform.md](file:///home/zane/Documents/NUNASync/docs/cross-platform.md).)*

---

## Running Automated Tests

```bash
# 1. Desktop (Vitest + TypeScript + Electron Vite build)
cd apps/desktop && npm test && npm run typecheck && npm run build

# 2. Ruby Agent (pure Ruby test suite)
cd agent/nunasync_agent && ruby -Itest test/run_all.rb

# 3. Signaling Worker (Vitest + TypeScript)
cd signaling/worker && npm test && npm run typecheck
```

### 3. Automated GitHub Releases

Pushing any `v*` tag (e.g. `v0.1.0`) triggers [.github/workflows/release-linux.yml](file:///home/zane/Documents/NUNASync/.github/workflows/release-linux.yml), which runs all Ruby, Worker, and Desktop tests and attaches the Linux `AppImage` and `.tar.gz` to a GitHub Release. Override `VITE_NUNASYNC_SIGNALING_URL` via GitHub Actions repository variables if you change Workers.
