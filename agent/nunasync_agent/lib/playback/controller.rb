# frozen_string_literal: true

require_relative '../vlc/launcher'
require_relative '../vlc/embedded_player'
require_relative '../vlc/library_locator'
require_relative 'state'

module NunaSync
  module Playback
    # Coordinates embedded libvlc (or external VLC HTTP fallback), polling, and state events.
    class Controller
      POLL_INTERVAL_SEC = 0.25
      COMMAND_SUPPRESSION_SEC = 0.75

      def initialize(event_sink:, launcher: Vlc::Launcher.new)
        @event_sink = event_sink
        @launcher = launcher
        @embedded_player = nil
        @embedded_mode = false
        @mutex = Mutex.new
        @client = nil
        @loaded_file_path = nil
        @last_state = State.idle
        @detector = ChangeDetector.new
        @polling = false
        @poll_thread = nil
        @initial_pause_guard_until = 0.0
      end

      def load_movie(file_path, embed_window_id: nil, viewport: nil)
        raise ArgumentError, "Movie file does not exist: #{file_path}" unless File.file?(file_path)

        state = @mutex.synchronize do
          use_embedded = embed_window_id.to_i.positive? && Vlc::LibraryLocator.embedded_supported?
          @detector.suppress_for(2.0)
          @initial_pause_guard_until = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 4.0

          if use_embedded
            @launcher.stop if @launcher.running?
            @client = nil
            @embedded_player ||= Vlc::EmbeddedPlayer.new
            @embedded_mode = true
            raw = @embedded_player.start_and_load(
              file_path: file_path,
              parent_xid: embed_window_id.to_i,
              viewport: viewport
            )
          else
            if @embedded_player&.running?
              @embedded_player.stop
            end
            @embedded_mode = false
            unless @launcher.running? && @client
              @client = @launcher.start
            end
            raw = @client.load_file_paused(file_path)
          end

          @loaded_file_path = file_path
          next_state = State.from_vlc_status(raw, vlc_running: true, embedded: @embedded_mode)
          @initial_pause_guard_until = 0.0 if next_state.status == 'paused'
          @last_state = next_state
          start_polling_locked
          next_state
        end

        emit_state(state)
        state.to_h.merge(loaded_file_path: @loaded_file_path)
      end

      def set_viewport(viewport)
        @mutex.synchronize do
          return { ok: true, embedded: @embedded_mode } unless @embedded_mode && @embedded_player

          @embedded_player.set_viewport(viewport)
          { ok: true, embedded: true }
        end
      end

      def play
        @mutex.synchronize { @initial_pause_guard_until = 0.0 }
        execute_command(&:play)
      end

      def pause
        execute_command(&:pause)
      end

      def seek(seconds)
        target = Float(seconds)
        raise ArgumentError, 'Seek seconds must be >= 0' if target.negative?

        execute_command { |backend| backend.seek(@embedded_mode ? target : target.round) }
      end

      def set_volume(volume)
        level = [[volume.to_i, 0].max, 100].min
        execute_command do |backend|
          if @embedded_mode
            backend.set_volume(level)
          else
            # VLC HTTP volume expects 0..256 for 0..100%.
            vlc_vol = ((level / 100.0) * 256.0).round
            backend.send(:request_json, '/requests/status.json', command: 'volume', val: vlc_vol.to_s)
          end
        end
      end

      def set_mute(muted)
        flag = !!muted
        execute_command do |backend|
          if @embedded_mode
            backend.set_mute(flag)
          else
            backend.send(:request_json, '/requests/status.json', command: 'volume', val: flag ? '0' : '256')
          end
        end
      end

      def stop
        state = @mutex.synchronize do
          stop_polling_locked
          @embedded_player&.stop
          @launcher.stop
          @client = nil
          @embedded_mode = false
          @loaded_file_path = nil
          @last_state = State.idle
        end

        emit_state(state)
        state.to_h.merge(loaded_file_path: nil)
      end

      def current_status
        @mutex.synchronize do
          backend = active_backend_locked
          if backend
            raw = backend.status
            @last_state = State.from_vlc_status(raw, vlc_running: true, embedded: @embedded_mode)
          else
            @last_state = State.idle
          end
          @last_state.to_h.merge(loaded_file_path: @loaded_file_path)
        end
      end

      def shutdown
        stop
      end

      private

      def active_backend_locked
        if @embedded_mode
          @embedded_player&.running? ? @embedded_player : nil
        else
          @launcher.running? && @client ? @client : nil
        end
      end

      def execute_command
        state = @mutex.synchronize do
          backend = active_backend_locked
          raise Vlc::HttpError, 'VLC player is not running. Open a movie first.' unless backend

          @detector.suppress_for(COMMAND_SUPPRESSION_SEC)
          raw = yield(backend)
          next_state = State.from_vlc_status(raw, vlc_running: true, embedded: @embedded_mode)
          @last_state = next_state
          next_state
        end

        emit_state(state)
        state.to_h.merge(loaded_file_path: @loaded_file_path)
      end

      def start_polling_locked
        return if @polling

        @polling = true
        @poll_thread = Thread.new do
          poll_loop
        end
      end

      def stop_polling_locked
        @polling = false
        thread = @poll_thread
        @poll_thread = nil
        thread.join(1.0) if thread && thread != Thread.current
      end

      def poll_loop
        loop do
          sleep POLL_INTERVAL_SEC

          state_to_emit = nil
          events_to_emit = []
          exited = false

          @mutex.synchronize do
            break unless @polling

            backend = active_backend_locked
            unless backend
              @polling = false
              @client = nil
              @embedded_mode = false
              @loaded_file_path = nil
              @last_state = State.idle
              state_to_emit = @last_state
              exited = true
              break
            end

            begin
              raw = backend.status
              current = State.from_vlc_status(raw, vlc_running: true, embedded: @embedded_mode)
              now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
              if now < @initial_pause_guard_until
                if current.status == 'playing'
                  @detector.suppress_for(COMMAND_SUPPRESSION_SEC)
                  raw = backend.pause
                  current = State.from_vlc_status(raw, vlc_running: true, embedded: @embedded_mode)
                end
                @initial_pause_guard_until = 0.0 if current.status == 'paused'
              end

              events_to_emit = @detector.detect(@last_state, current)
              if current != @last_state || !events_to_emit.empty?
                state_to_emit = current
              end
              @last_state = current
            rescue Vlc::HttpError, Vlc::EmbeddedPlayerError
              nil
            end
          end

          emit_state(state_to_emit) if state_to_emit
          events_to_emit.each { |ev| @event_sink.call('local_change', ev) }
          @event_sink.call('vlc_exited', {}) if exited
          break unless @polling
        end
      end

      def emit_state(state)
        @event_sink.call('playback_state', state.to_h.merge(loaded_file_path: @loaded_file_path))
      end
    end
  end
end
