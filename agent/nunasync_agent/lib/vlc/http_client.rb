# frozen_string_literal: true

require 'json'
require 'net/http'
require 'uri'

module NunaSync
  module Vlc
    class HttpError < StandardError; end

    # Talks strictly to VLC's localhost-only Lua HTTP interface over HTTP Basic Auth.
    class HttpClient
      ALLOWED_HOSTS = ['127.0.0.1'].freeze

      attr_reader :host, :port

      def initialize(port:, password:, host: '127.0.0.1', open_timeout: 2, read_timeout: 3)
        unless ALLOWED_HOSTS.include?(host)
          raise ArgumentError, "Refusing non-localhost VLC HTTP host: #{host}"
        end

        @host = host
        @port = Integer(port)
        @password = password.to_s
        @open_timeout = open_timeout
        @read_timeout = read_timeout
      end

      def self.path_to_file_uri(file_path)
        expanded = File.expand_path(file_path)
        normalized = expanded.tr('\\', '/')
        normalized = "/#{normalized}" unless normalized.start_with?('/')
        encoded = normalized.split('/', -1).map { |segment| encode_uri_segment(segment) }.join('/')
        "file://#{encoded}"
      end

      def self.encode_uri_segment(segment)
        return segment if segment.match?(/\A[A-Za-z]:\z/)

        URI::DEFAULT_PARSER.escape(segment, /[^A-Za-z0-9\-_.~]/)
      end
      private_class_method :encode_uri_segment

      def status
        request_json('/requests/status.json')
      end

      def load_file_paused(file_path, wait_timeout_sec: 2.5)
        uri_str = self.class.path_to_file_uri(file_path)
        request_json('/requests/status.json', command: 'pl_empty')
        data = request_json('/requests/status.json', command: 'in_play', input: uri_str)

        # VLC opens input asynchronously after `in_play` returns (often still reporting "stopped").
        # Wait briefly for demux/state transition, then enforce pause at 0s so cold launches never auto-play.
        deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + wait_timeout_sec
        while data['state'] == 'stopped' && Process.clock_gettime(Process::CLOCK_MONOTONIC) < deadline
          sleep 0.05
          data = status
        end

        if data['state'] == 'playing'
          data = pause
        end

        if data['time'].to_i > 0
          data = seek(0)
          data = pause if data['state'] == 'playing'
        end

        data
      end

      def play
        request_json('/requests/status.json', command: 'pl_forceresume')
      end

      def pause
        request_json('/requests/status.json', command: 'pl_forcepause')
      end

      def seek(seconds)
        target = [seconds.to_i, 0].max
        request_json('/requests/status.json', command: 'seek', val: target.to_s)
      end

      def stop
        request_json('/requests/status.json', command: 'pl_stop')
      end

      def set_volume(percent)
        clamped = [[percent.to_i, 0].max, 100].min
        vlc_val = ((clamped / 100.0) * 256.0).round
        request_json('/requests/status.json', command: 'volume', val: vlc_val.to_s)
      end

      def set_mute(muted)
        request_json('/requests/status.json', command: 'volume', val: muted ? '0' : '256')
      end

      private

      def request_json(path, params = {})
        query = params.empty? ? '' : "?#{URI.encode_www_form(params)}"
        uri = URI::HTTP.build(host: @host, port: @port, path: path)
        full_path = "#{uri.path}#{query}"

        http = Net::HTTP.new(@host, @port)
        http.open_timeout = @open_timeout
        http.read_timeout = @read_timeout

        request = Net::HTTP::Get.new(full_path)
        request.basic_auth('', @password)

        response = http.request(request)
        unless response.is_a?(Net::HTTPSuccess)
          raise HttpError, "VLC HTTP #{response.code}: #{response.message}"
        end

        JSON.parse(response.body)
      rescue JSON::ParserError => e
        raise HttpError, "Invalid JSON from VLC HTTP interface: #{e.message}"
      rescue SystemCallError, Timeout::Error, IOError => e
        raise HttpError, "Failed to reach VLC HTTP interface: #{e.message}"
      end
    end
  end
end
