# frozen_string_literal: true

require_relative 'test_helper'

class VlcLocatorTest
  include NunaTest::Assertions

  def test_uses_override_env_when_executable
    path = NunaSync::Vlc::Locator.locate(
      env: { 'NUNASYNC_VLC_PATH' => '/custom/vlc' },
      host_os: 'linux',
      file_exists: ->(p) { p == '/custom/vlc' }
    )
    assert_equal '/custom/vlc', path
  end

  def test_raises_when_override_env_missing
    assert_raises(NunaSync::Vlc::VlcNotFoundError) do
      NunaSync::Vlc::Locator.locate(
        env: { 'NUNASYNC_VLC_PATH' => '/missing/vlc' },
        host_os: 'linux',
        file_exists: ->(_) { false }
      )
    end
  end

  def test_finds_linux_standard_path
    path = NunaSync::Vlc::Locator.locate(
      env: { 'PATH' => '' },
      host_os: 'x86_64-linux',
      file_exists: ->(p) { p == '/usr/bin/vlc' }
    )
    assert_equal '/usr/bin/vlc', path
  end

  def test_finds_windows_candidate
    path = NunaSync::Vlc::Locator.locate(
      env: { 'PATH' => '' },
      host_os: 'mingw32',
      file_exists: ->(p) { p == 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe' }
    )
    assert_equal 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe', path
  end

  def test_finds_macos_candidate
    path = NunaSync::Vlc::Locator.locate(
      env: { 'PATH' => '' },
      host_os: 'darwin23',
      file_exists: ->(p) { p == '/Applications/VLC.app/Contents/MacOS/VLC' }
    )
    assert_equal '/Applications/VLC.app/Contents/MacOS/VLC', path
  end
end

NunaTest.register(VlcLocatorTest)
NunaTest.run_all if $PROGRAM_NAME == __FILE__
