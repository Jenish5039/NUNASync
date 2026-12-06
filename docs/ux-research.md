# NUNASync UX Research & Co-Watching Psychology

NUNASync is designed as a lightweight, distraction-free watch-party companion alongside your native **VLC Media Player** window—with no chat clutter, social feeds, or account friction:

1. **Native Player Freedom + Zero Bloat**:
   - Letting VLC run natively in its own window preserves full hardware video decoding, Wayland/X11 smoothness, subtitles, audio tracks, and native fullscreen—while keeping NUNASync compact and lightweight.
2. **Bidirectional Mirroring (`VLC ↔ NUNASync ↔ Peer VLC`)**:
   - Users naturally pause, play, or scrub inside VLC itself (`Space`, mouse clicks). Polling VLC every `150ms` detects direct VLC interactions immediately and mirrors them onto connected peers' VLC players.
3. **Social Presence & Doherty Threshold (`< 400ms` Sync Feedback)**:
   - A live presence pill (`Watching together · RTT`) and momentary sync feedback in the dock (`"Synced VLC pause @ 14:22"`) confirm both players moved together without intrusive chat overlays.
4. **Familiar Ergonomics**:
   - Standard shortcuts inside NUNASync (`Space`, `←/→`, `M`), hover timeline timestamp preview, and local VLC volume/mute control.
