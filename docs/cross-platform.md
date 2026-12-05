# Cross-Platform Notes & OS Assumptions

NUNASync builds and stabilizes **Phase 1 (Linux)** first while keeping OS-specific details isolated behind thin adapters.

---

## 1. VLC Discovery & Launch (`agent/nunasync_agent/lib/vlc/locator.rb`)

- **Linux (Active)**:
  - Searches `PATH` (`vlc`) and standard locations (`/usr/bin/vlc`, `/usr/local/bin/vlc`, `/snap/bin/vlc`).
  - Assumes native package installation (`dnf` / `apt` / `pacman`). Sandboxed Flatpak installs (`flatpak run org.videolan.VLC`) use different sandboxing/localhost behavior and will require an explicit adapter if supported later.
  - Launches VLC with `--extraintf http --http-host 127.0.0.1 --http-port <ephemeral_port> --http-password <random_hex> --start-paused`.
- **Windows (Milestone 9)**:
  - Candidate paths defined for `C:\Program Files\VideoLAN\VLC\vlc.exe` and `C:\Program Files (x86)\VideoLAN\VLC\vlc.exe`.
  - `HttpClient.path_to_file_uri` normalizes Windows backslashes and drive letters (`file:///C:/...`).
  - Process termination (`Launcher#stop`) uses `SIGTERM` on POSIX; Windows will need `taskkill` or `Process.kill('KILL', pid)` adjustments during Milestone 9 testing.
- **macOS (Milestone 9)**:
  - Candidate paths defined for `/Applications/VLC.app/Contents/MacOS/VLC` and `~/Applications/VLC.app/Contents/MacOS/VLC`.
  - Will require testing macOS Gatekeeper / local loopback permissions.

---

## 2. Ruby Runtime (`apps/desktop/src/main/services/agentProcessService.ts`)

- **Linux Dev (Active)**: Expects `ruby` on `PATH` (tested with Ruby `4.0.10` on Fedora 44) and uses pure Ruby stdlib (no native C-extension gems) so the agent is easy to package later.
- **Override**: `NUNASYNC_RUBY_PATH` and `NUNASYNC_AGENT_PATH` allow pointing to bundled runtimes in Milestones 8 & 9.

---

## 3. Windowing & Display (Linux Wayland)

- Tested on Fedora 44 Workstation (`XDG_SESSION_TYPE=wayland`).
- Electron and VLC launch cleanly; packaged releases in Milestone 8 should verify Wayland/XWayland behavior across major distros.
