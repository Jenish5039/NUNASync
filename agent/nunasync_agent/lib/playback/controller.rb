# frozen_string_literal: true

require_relative '../vlc/launcher'
require_relative 'state'

module NunaSync
  module Playback
    # Coordinates external VLC lifecycle, playback commands, fast polling, and local change events.
    class Controller
      POLL_INTERVAL_SEC = 0.15
      COMMAND_SUPPRESSION_SEC = 0.75

      def initialize(event_sink:, launcher: Vlc::Launcher.new)
        @event_sink = event_sink
        @launcher = launcher
        @mutex = Mutex.new
        @client = nil
        @loaded_file_path = nil
        @last_state = State.idle
        @detector = ChangeDetector.new
        @polling = false
        @poll_thread = nil
        @initial_pause_guard_until = 0.0
      end

      def load_movie(file_path)
        raise ArgumentError, "Movie file does not exist: #{file_path}" unless File.file?(file_path)

        state = @mutex.synchronize do
          unless @launcher.running? && @client
            @client = @launcher.start
          end

          @detector.suppress_for(2.0)
          @initial_pause_guard_until = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 4.0
          raw = @client.load_file_paused(file_path)
          @loaded_file_path = file_path
          next_state = State.from_vlc_status(raw, vlc_running: true)
          @initial_pause_guard_until = 0.0 if next_state.status == 'paused'
          @last_state = next_state
          start_polling_locked
          next_state
        end

        emit_state(state)
        state.to_h.merge(loaded_file_path: @loaded_file_path)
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

        execute_command { |client| client.seek(target.round) }
      end

      def set_volume(volume)
        execute_command { |client| client.set_volume(volume) }
      end

      def set_mute(muted)
        execute_command { |client| client.set_mute(muted) }
      end

      def stop
        state = @mutex.synchronize do
          stop_polling_locked
          @launcher.stop
          @client = nil
          @loaded_file_path = nil
          @last_state = State.idle
        end

        emit_state(state)
        state.to_h.merge(loaded_file_path: nil)
      end

      def current_status
        @mutex.synchronize do
          if @launcher.running? && @client
            raw = @client.status
            @last_state = State.from_vlc_status(raw, vlc_running: true)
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

      def execute_command
        state = @mutex.synchronize do
          raise Vlc::HttpError, 'VLC is not running. Open a movie first.' unless @launcher.running? && @client

          @detector.suppress_for(COMMAND_SUPPRESSION_SEC)
          raw = yield(@client)
          next_state = State.from_vlc_status(raw, vlc_running: true)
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

            unless @launcher.running? && @client
              @polling = false
              @client = nil
              @loaded_file_path = nil
              @last_state = State.idle
              state_to_emit = @last_state
              exited = true
              break
            end

            begin
              raw = @client.status
              current = State.from_vlc_status(raw, vlc_running: true)
              now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
              if now < @initial_pause_guard_until
                if current.status == 'playing'
                  @detector.suppress_for(COMMAND_SUPPRESSION_SEC)
                  raw = @client.pause
                  current = State.from_vlc_status(raw, vlc_running: true)
                end
                @initial_pause_guard_until = 0.0 if current.status == 'paused'
              end

              events_to_emit = @detector.detect(@last_state, current)
              if current != @last_state || !events_to_emit.empty?
                state_to_emit = current
              end
              @last_state = current
            rescue Vlc::HttpError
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
