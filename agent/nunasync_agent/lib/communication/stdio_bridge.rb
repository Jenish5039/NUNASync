# frozen_string_literal: true

require 'json'

module NunaSync
  module Communication
    # Thread-safe Line-Delimited JSON (NDJSON) bridge over stdin and stdout.
    class StdioBridge
      def initialize(input: $stdin, output: $stdout, controller_factory: nil)
        @input = input
        @output = output
        @output.sync = true if @output.respond_to?(:sync=)
        @write_mutex = Mutex.new
        @running = true
        @controller = controller_factory.call(method(:emit_event))
      end

      def run
        while @running && (line = @input.gets)
          trimmed = line.strip
          next if trimmed.empty?

          handle_line(trimmed)
        end
      ensure
        @controller.shutdown
      end

      def emit_event(event_name, data)
        write_message(kind: 'event', event: event_name, data: data)
      end

      private

      def handle_line(raw_line)
        msg = JSON.parse(raw_line)
        id = msg['id']
        type = msg['type'].to_s
        payload = msg['payload'].is_a?(Hash) ? msg['payload'] : {}

        data = dispatch(type, payload)
        write_message(kind: 'response', id: id, ok: true, data: data) if id
      rescue JSON::ParserError => e
        emit_event('error', message: "Malformed JSON command: #{e.message}")
      rescue StandardError => e
        if id
          write_message(kind: 'response', id: id, ok: false, error: e.message)
        else
          emit_event('error', message: e.message)
        end
      end

      def dispatch(type, payload)
        case type
        when 'ping'
          { ruby_version: RUBY_VERSION }
        when 'load_movie'
          @controller.load_movie(
            payload.fetch('file_path'),
            embed_window_id: payload['embed_window_id'],
            viewport: payload['viewport']
          )
        when 'set_viewport'
          @controller.set_viewport(payload)
        when 'set_volume'
          @controller.set_volume(payload.fetch('volume'))
        when 'set_mute'
          @controller.set_mute(payload.fetch('muted'))
        when 'play'
          @controller.play
        when 'pause'
          @controller.pause
        when 'seek'
          @controller.seek(payload.fetch('seconds'))
        when 'stop'
          @controller.stop
        when 'status'
          @controller.current_status
        when 'shutdown'
          @running = false
          @controller.shutdown
          { stopped: true }
        else
          raise ArgumentError, "Unknown agent command: #{type}"
        end
      end

      def write_message(hash)
        serialized = JSON.generate(hash)
        @write_mutex.synchronize do
          @output.puts(serialized)
          @output.flush
        end
      rescue IOError, Errno::EPIPE
        @running = false
      end
    end
  end
end
