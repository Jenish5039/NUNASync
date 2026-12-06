# frozen_string_literal: true

require 'fiddle'
require_relative 'library_locator'

module NunaSync
  module Vlc
    class EmbeddedPlayerError < StandardError; end

    # Embeds libvlc video playback inside an X11 sub-window owned by Electron's BrowserWindow.
    class EmbeddedPlayer
      STATE_MAP = {
        0 => 'stopped', # libvlc_NothingSpecial
        1 => 'stopped', # libvlc_Opening
        2 => 'paused',  # libvlc_Buffering
        3 => 'playing', # libvlc_Playing
        4 => 'paused',  # libvlc_Paused
        5 => 'stopped', # libvlc_Stopped
        6 => 'stopped', # libvlc_Ended
        7 => 'stopped'  # libvlc_Error
      }.freeze

      def self.clamp_viewport(viewport)
        raw = viewport || {}
        x = (raw['x'] || raw[:x] || 0).to_i
        y = (raw['y'] || raw[:y] || 0).to_i
        width = [(raw['width'] || raw[:width] || 640).to_i, 1].max
        height = [(raw['height'] || raw[:height] || 360).to_i, 1].max
        visible = raw.key?('visible') ? !!raw['visible'] : (raw.key?(:visible) ? !!raw[:visible] : true)

        { x: [x, 0].max, y: [y, 0].max, width: width, height: height, visible: visible }
      end

      def initialize(libvlc_path: nil, libx11_path: nil)
        @libvlc_path = libvlc_path || LibraryLocator.find_libvlc
        @libx11_path = libx11_path || LibraryLocator.find_libx11
        raise EmbeddedPlayerError, 'libvlc.so.5 or libX11.so.6 not found' unless @libvlc_path && @libx11_path

        @x11 = nil
        @vlc = nil
        @display = nil
        @child_window = nil
        @parent_xid = nil
        @vlc_instance = nil
        @media_player = nil
        @loaded_file_path = nil
        @desired_volume = 100
        @desired_muted = false
        @viewport = self.class.clamp_viewport({})
      end

      def running?
        !@media_player.nil? && !@media_player.null?
      end

      def start_and_load(file_path:, parent_xid:, viewport: nil)
        raise EmbeddedPlayerError, 'Invalid parent X11 window handle' unless parent_xid.to_i.positive?

        ensure_initialized(parent_xid.to_i, viewport)
        load_media_paused(file_path)
      end

      def set_viewport(viewport)
        @viewport = self.class.clamp_viewport(viewport)
        return unless @display && !@display.null? && @child_window && @child_window.positive?

        @fn_x_move_resize.call(
          @display,
          @child_window,
          @viewport[:x],
          @viewport[:y],
          @viewport[:width],
          @viewport[:height]
        )

        if @viewport[:visible]
          @fn_x_map.call(@display, @child_window)
        else
          @fn_x_unmap.call(@display, @child_window)
        end
        @fn_x_flush.call(@display)
      end

      def play
        ensure_player!
        @fn_mp_set_pause.call(@media_player, 0)
        wait_for_state(3, timeout_sec: 0.5)
        @fn_audio_set_volume.call(@media_player, @desired_volume)
        @fn_audio_set_mute.call(@media_player, @desired_muted ? 1 : 0)
        status
      end

      def pause
        ensure_player!
        @fn_mp_set_pause.call(@media_player, 1)
        wait_for_state(4, timeout_sec: 0.5)
        status
      end

      def seek(seconds)
        ensure_player!
        target_ms = [Float(seconds) * 1000.0, 0.0].max.round
        @fn_mp_set_time.call(@media_player, target_ms)
        sleep 0.04
        status
      end

      def set_volume(volume)
        ensure_player!
        @desired_volume = [[volume.to_i, 0].max, 100].min
        @fn_audio_set_volume.call(@media_player, @desired_volume)
        sleep 0.03
        status
      end

      def set_mute(muted)
        ensure_player!
        @desired_muted = !!muted
        @fn_audio_set_mute.call(@media_player, @desired_muted ? 1 : 0)
        sleep 0.03
        status
      end

      def status
        return idle_hash unless running?

        raw_state = @fn_mp_get_state.call(@media_player)
        state_name = STATE_MAP.fetch(raw_state, 'stopped')
        time_ms = [@fn_mp_get_time.call(@media_player), 0].max
        length_ms = [@fn_mp_get_length.call(@media_player), 0].max
        raw_vol = @fn_audio_get_volume.call(@media_player)
        volume = (raw_vol.positive? || @desired_volume.zero?) ? [[raw_vol, 0].max, 100].min : @desired_volume
        raw_mute = @fn_audio_get_mute.call(@media_player)
        muted = raw_mute >= 0 ? (raw_mute == 1) : @desired_muted

        time_sec = (time_ms / 1000.0).round
        length_sec = (length_ms / 1000.0).round
        position = length_ms.positive? ? [time_ms.to_f / length_ms.to_f, 1.0].min : 0.0

        {
          'state' => state_name,
          'time' => time_sec,
          'length' => length_sec,
          'position' => position,
          'rate' => 1.0,
          'volume' => volume,
          'muted' => muted
        }
      end

      def stop
        release_media_player

        if @display && !@display.null?
          if @child_window&.positive?
            @fn_x_destroy.call(@display, @child_window)
            @fn_x_flush.call(@display)
          end
          @fn_x_close.call(@display)
        end

        if @vlc_instance && !@vlc_instance.null?
          @fn_vlc_release.call(@vlc_instance)
        end
      ensure
        @child_window = nil
        @parent_xid = nil
        @display = nil
        @vlc_instance = nil
        @loaded_file_path = nil
      end

      private

      def ensure_initialized(parent_xid, viewport)
        load_symbols if @x11.nil? || @vlc.nil?

        if @parent_xid && @parent_xid != parent_xid
          stop
        end

        if @display.nil? || @display.null?
          @fn_x_init_threads.call
          @display = @fn_x_open.call(nil)
          raise EmbeddedPlayerError, 'Failed to open X11 display for embedded VLC' if @display.null?
        end

        @viewport = self.class.clamp_viewport(viewport)
        if @child_window.nil? || @child_window <= 0
          @parent_xid = parent_xid
          @child_window = @fn_x_create.call(
            @display,
            @parent_xid,
            @viewport[:x],
            @viewport[:y],
            @viewport[:width],
            @viewport[:height],
            0,
            0,
            0
          )
          raise EmbeddedPlayerError, 'Failed to create X11 video sub-window' if @child_window <= 0
        end

        set_viewport(@viewport)

        if @vlc_instance.nil? || @vlc_instance.null?
          # Force XCB X11 video output (--vout=xcb_x11) and software avcodec decode so proprietary
          # GLX/NVIDIA drivers do not crash inside embedded X11 sub-windows on XWayland.
          args = ['--quiet', '--no-video-title-show', '--vout=xcb_x11', '--avcodec-hw=none']
          arg_ptrs = args.map { |arg| Fiddle::Pointer[arg] }
          argv_buf = arg_ptrs.map { |ptr| [ptr.to_i].pack('Q') }.join
          argv_ptr = Fiddle::Pointer[argv_buf]
          @vlc_instance = @fn_vlc_new.call(args.length, argv_ptr)
          raise EmbeddedPlayerError, 'libvlc_new failed' if @vlc_instance.null?
        end
      end

      def load_media_paused(file_path)
        release_media_player

        media = @fn_media_new_path.call(@vlc_instance, file_path)
        raise EmbeddedPlayerError, "Failed to open media: #{file_path}" if media.null?

        @fn_media_add_option.call(media, ':start-paused')
        mp = @fn_mp_new_from_media.call(media)
        @fn_media_release.call(media)
        raise EmbeddedPlayerError, 'libvlc_media_player_new_from_media failed' if mp.null?

        @media_player = mp
        @loaded_file_path = file_path
        @fn_mp_set_xwindow.call(@media_player, @child_window)

        rc = @fn_mp_play.call(@media_player)
        raise EmbeddedPlayerError, 'libvlc_media_player_play failed' unless rc.zero?

        deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3.0
        while Process.clock_gettime(Process::CLOCK_MONOTONIC) < deadline
          raw_state = @fn_mp_get_state.call(@media_player)
          if raw_state == 3
            @fn_mp_set_pause.call(@media_player, 1)
            @fn_mp_set_time.call(@media_player, 0) if @fn_mp_get_time.call(@media_player).positive?
            break
          elsif raw_state == 4 && @fn_mp_get_length.call(@media_player).positive?
            break
          elsif raw_state == 7
            raise EmbeddedPlayerError, 'libvlc reported playback error while opening file'
          end
          sleep 0.03
        end

        status
      end

      def wait_for_state(target_state, timeout_sec: 0.4)
        deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + timeout_sec
        while Process.clock_gettime(Process::CLOCK_MONOTONIC) < deadline
          return if @fn_mp_get_state.call(@media_player) == target_state

          sleep 0.015
        end
      end

      def release_media_player
        return unless @media_player && !@media_player.null?

        @fn_mp_stop.call(@media_player)
        @fn_mp_release.call(@media_player)
        @media_player = nil
      end

      def ensure_player!
        raise EmbeddedPlayerError, 'Embedded VLC is not active' unless running?
      end

      def idle_hash
        {
          'state' => 'stopped',
          'time' => 0,
          'length' => 0,
          'position' => 0.0,
          'rate' => 1.0,
          'volume' => 100,
          'muted' => false
        }
      end

      def load_symbols
        @x11 = Fiddle.dlopen(@libx11_path)
        @vlc = Fiddle.dlopen(@libvlc_path)

        @fn_x_init_threads = Fiddle::Function.new(@x11['XInitThreads'], [], Fiddle::TYPE_INT)
        @fn_x_open = Fiddle::Function.new(@x11['XOpenDisplay'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOIDP)
        @fn_x_create = Fiddle::Function.new(
          @x11['XCreateSimpleWindow'],
          [
            Fiddle::TYPE_VOIDP, Fiddle::TYPE_ULONG,
            Fiddle::TYPE_INT, Fiddle::TYPE_INT,
            Fiddle::TYPE_UINT, Fiddle::TYPE_UINT,
            Fiddle::TYPE_UINT, Fiddle::TYPE_ULONG, Fiddle::TYPE_ULONG
          ],
          Fiddle::TYPE_ULONG
        )
        @fn_x_move_resize = Fiddle::Function.new(
          @x11['XMoveResizeWindow'],
          [Fiddle::TYPE_VOIDP, Fiddle::TYPE_ULONG, Fiddle::TYPE_INT, Fiddle::TYPE_INT, Fiddle::TYPE_UINT, Fiddle::TYPE_UINT],
          Fiddle::TYPE_INT
        )
        @fn_x_map = Fiddle::Function.new(@x11['XMapWindow'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_ULONG], Fiddle::TYPE_INT)
        @fn_x_unmap = Fiddle::Function.new(@x11['XUnmapWindow'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_ULONG], Fiddle::TYPE_INT)
        @fn_x_destroy = Fiddle::Function.new(@x11['XDestroyWindow'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_ULONG], Fiddle::TYPE_INT)
        @fn_x_flush = Fiddle::Function.new(@x11['XFlush'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_INT)
        @fn_x_close = Fiddle::Function.new(@x11['XCloseDisplay'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_INT)

        @fn_vlc_new = Fiddle::Function.new(@vlc['libvlc_new'], [Fiddle::TYPE_INT, Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOIDP)
        @fn_vlc_release = Fiddle::Function.new(@vlc['libvlc_release'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOID)
        @fn_media_new_path = Fiddle::Function.new(@vlc['libvlc_media_new_path'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOIDP)
        @fn_media_add_option = Fiddle::Function.new(@vlc['libvlc_media_add_option'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOID)
        @fn_media_release = Fiddle::Function.new(@vlc['libvlc_media_release'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOID)
        @fn_mp_new_from_media = Fiddle::Function.new(@vlc['libvlc_media_player_new_from_media'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOIDP)
        @fn_mp_release = Fiddle::Function.new(@vlc['libvlc_media_player_release'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOID)
        @fn_mp_set_xwindow = Fiddle::Function.new(@vlc['libvlc_media_player_set_xwindow'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_UINT], Fiddle::TYPE_VOID)
        @fn_mp_play = Fiddle::Function.new(@vlc['libvlc_media_player_play'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_INT)
        @fn_mp_set_pause = Fiddle::Function.new(@vlc['libvlc_media_player_set_pause'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_VOID)
        @fn_mp_set_time = Fiddle::Function.new(@vlc['libvlc_media_player_set_time'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_LONG_LONG], Fiddle::TYPE_VOID)
        @fn_mp_get_time = Fiddle::Function.new(@vlc['libvlc_media_player_get_time'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_LONG_LONG)
        @fn_mp_get_length = Fiddle::Function.new(@vlc['libvlc_media_player_get_length'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_LONG_LONG)
        @fn_mp_get_state = Fiddle::Function.new(@vlc['libvlc_media_player_get_state'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_INT)
        @fn_mp_stop = Fiddle::Function.new(@vlc['libvlc_media_player_stop'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_VOID)
        @fn_audio_set_volume = Fiddle::Function.new(@vlc['libvlc_audio_set_volume'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
        @fn_audio_get_volume = Fiddle::Function.new(@vlc['libvlc_audio_get_volume'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_INT)
        @fn_audio_set_mute = Fiddle::Function.new(@vlc['libvlc_audio_set_mute'], [Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_VOID)
        @fn_audio_get_mute = Fiddle::Function.new(@vlc['libvlc_audio_get_mute'], [Fiddle::TYPE_VOIDP], Fiddle::TYPE_INT)
      end
    end
  end
end
