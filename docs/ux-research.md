# NUNASync UX Research & Co-Watching Psychology

NUNASync is designed around a focused watch-party workflow without chat, social feeds, or account friction. Every visual and interaction choice maps to established UX psychology principles:

1. **Cognitive Load Theory (`Setup Mode` → `Cinema Mode`)**:
   - Before playback, Step 1 (`Connect`) and Step 2 (`Choose Movie`) guide pairing and file verification cleanly.
   - Once **Open VLC Player** runs, setup cards collapse into a compact single-line Session Strip so ~80% of the window belongs to the embedded movie stage.

2. **Social Presence & Doherty Threshold (`< 400ms` Sync Feedback)**:
   - Remote co-watching creates uncertainty if controls feel silent.
   - A live header presence pill (`Watching together · RTT`) and momentary action feedback in the dock (`"Synced play from peer @ 14:22"`) confirm shared state immediately without intrusive chat overlays.

3. **Fitts's Law & Safe Z-Order**:
   - Transport controls stay anchored cleanly below the X11 embedded video surface so native video frames never occlude buttons, hover tooltips, or modals.
   - Opening **Settings** automatically unmaps the native X11 video window (`XUnmapWindow`) and restores it when closed.

4. **Familiar Mental Models & Ergonomics**:
   - Standard player shortcuts (`Space` Play/Pause, `←/→` ±10s, `M` local Mute, `F` Fullscreen, `Esc` close dialog), hover timeline timestamp preview, and a local-only Volume slider.
