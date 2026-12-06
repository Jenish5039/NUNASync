# frozen_string_literal: true

require_relative 'test_helper'

class EmbeddedPlayerTest
  include NunaTest::Assertions

  def test_clamps_viewport_bounds_and_visibility
    clamped = NunaSync::Vlc::EmbeddedPlayer.clamp_viewport(
      'x' => -20,
      'y' => -5,
      'width' => 0,
      'height' => 360,
      'visible' => false
    )

    assert_equal({ x: 0, y: 0, width: 1, height: 360, visible: false }, clamped)
  end

  def test_locates_debian_and_fedora_libvlc_paths
    fedora_hit = NunaSync::Vlc::LibraryLocator.find_libvlc(
      env: {},
      file_exists: ->(path) { path == '/usr/lib64/libvlc.so.5' },
      loader: ->(path) { raise Fiddle::DLError unless path == '/usr/lib64/libvlc.so.5'; Object.new }
    )
    assert_equal '/usr/lib64/libvlc.so.5', fedora_hit

    ubuntu_hit = NunaSync::Vlc::LibraryLocator.find_libvlc(
      env: {},
      file_exists: ->(path) { path == '/usr/lib/x86_64-linux-gnu/libvlc.so.5' },
      loader: ->(path) { raise Fiddle::DLError unless path == '/usr/lib/x86_64-linux-gnu/libvlc.so.5'; Object.new }
    )
    assert_equal '/usr/lib/x86_64-linux-gnu/libvlc.so.5', ubuntu_hit
  end

  def test_normalizes_embedded_state_with_volume_and_mute
    state = NunaSync::Playback::State.from_vlc_status(
      { 'state' => 'paused', 'time' => 12, 'length' => 240, 'position' => 0.05, 'volume' => 72, 'muted' => true },
      vlc_running: true,
      embedded: true,
      observed_at: 5.0
    )

    assert_equal true, state.embedded
    assert_equal 72, state.volume
    assert_equal true, state.muted
  end
end

NunaTest.register(EmbeddedPlayerTest)
NunaTest.run_all if $PROGRAM_NAME == __FILE__
