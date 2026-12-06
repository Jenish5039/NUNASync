# frozen_string_literal: true

require_relative 'test_helper'

class PlaybackStateTest
  include NunaTest::Assertions

  def test_normalizes_vlc_status_payload
    state = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'paused', 'time' => 42, 'length' => 120, 'position' => 0.35, 'rate' => 1 },
      vlc_running: true,
      observed_at: 10.0
    )

    assert_equal 'paused', state.status
    assert_equal 42, state.time_sec
    assert_equal 120, state.length_sec
    assert_equal true, state.vlc_running
    assert_equal 0.35, state.position
  end

  def test_detects_local_play_and_pause_transitions
    detector = NunaSync::Playback::ChangeDetector.new
    paused = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'paused', 'time' => 10, 'length' => 100, 'position' => 0.1 },
      observed_at: 1.0
    )
    playing = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'playing', 'time' => 10, 'length' => 100, 'position' => 0.1 },
      observed_at: 1.25
    )

    events = detector.detect(paused, playing)
    assert_equal [{ type: 'play', time_sec: 10 }], events
  end

  def test_detects_local_seek_while_playing
    detector = NunaSync::Playback::ChangeDetector.new
    t1 = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'playing', 'time' => 20, 'length' => 300, 'position' => 0.06 },
      observed_at: 10.0
    )
    t2 = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'playing', 'time' => 65, 'length' => 300, 'position' => 0.21 },
      observed_at: 10.25
    )

    events = detector.detect(t1, t2)
    assert_equal [{ type: 'seek', time_sec: 65 }], events
  end

  def test_suppresses_events_during_agent_command_window
    detector = NunaSync::Playback::ChangeDetector.new
    detector.suppress_for(1.0, now: 10.0)

    t1 = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'paused', 'time' => 10, 'length' => 300, 'position' => 0.03 },
      observed_at: 10.1
    )
    t2 = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'playing', 'time' => 50, 'length' => 300, 'position' => 0.16 },
      observed_at: 10.5
    )

    assert_equal [], detector.detect(t1, t2)
  end

  def test_pause_transition_does_not_emit_spurious_seek
    detector = NunaSync::Playback::ChangeDetector.new
    playing = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'playing', 'time' => 10, 'length' => 300, 'position' => 0.03 },
      observed_at: 10.0
    )
    paused = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'paused', 'time' => 11, 'length' => 300, 'position' => 0.036 },
      observed_at: 10.15
    )

    assert_equal [{ type: 'pause', time_sec: 11 }], detector.detect(playing, paused)
  end
end

NunaTest.register(PlaybackStateTest)
NunaTest.run_all if $PROGRAM_NAME == __FILE__
