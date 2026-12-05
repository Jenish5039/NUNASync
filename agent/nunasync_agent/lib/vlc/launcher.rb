# frozen_string_literal: true

require 'securerandom'
require 'socket'
require_relative 'locator'
require_relative 'http_client'

module NunaSync
  module Vlc
    class LaunchError < StandardError; end

    # Launches VLC bound exclusively to 127.0.0.1 with a per-session HTTP password.
    class Launcher
      attr_reader :port, :pid

      def initialize(vlc_path: nil)
        @vlc_path = vlc_path
        @port = nil
        @password = nil
        @pid = nil
      end

      def start(startup_timeout_sec: 8.0)
        stop if running?

        binary = @vlc_path || Locator.locate
        @port = allocate_localhost_port
        @password = SecureRandom.hex(16)

        args = [
          binary,
          '--extraintf', 'http',
          '--http-host', '127.0.0.1',
          '--http-port', @port.to_s,
          '--http-password', @password,
          '--no-one-instance',
          '--no-qt-privacy-ask',
          '--qt-continue=0',
          '--start-paused',
          '--no-video-title-show'
        ]

        # Redirect VLC stdio away from the agent's stdout so VLC logs never corrupt NDJSON IPC.
        @pid = Process.spawn(*args, in: File::NULL, out: File::NULL, err: File::NULL)

        client = HttpClient.new(port: @port, password: @password)
        wait_until_ready(client, startup_timeout_sec)
        client
      rescue StandardError
        stop
        raise
      end

      def running?
        return false unless @pid

        result = Process.waitpid(@pid, Process::WNOHANG)
        if result.nil?
          true
        else
          @pid = nil
          false
        end
      rescue Errno::ECHILD
        @pid = nil
        false
      end

      def stop
        return unless @pid

        pid_to_stop = @pid
        @pid = nil

        begin
          Process.kill('TERM', pid_to_stop)
        rescue Errno::ESRCH
          return
        end

        deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 2.0
        while Process.clock_gettime(Process::CLOCK_MONOTONIC) < deadline
          return if Process.waitpid(pid_to_stop, Process::WNOHANG)

          sleep 0.05
        end

        begin
          Process.kill('KILL', pid_to_stop)
          Process.waitpid(pid_to_stop)
        rescue Errno::ESRCH, Errno::ECHILD
          nil
        end
      end

      private

      def allocate_localhost_port
        server = TCPServer.new('127.0.0.1', 0)
        server.addr[1]
      ensure
        server&.close
      end

      def wait_until_ready(client, timeout_sec)
        deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + timeout_sec
        last_error = nil

        while Process.clock_gettime(Process::CLOCK_MONOTONIC) < deadline
          raise LaunchError, 'VLC exited before its HTTP interface became ready' unless running?

          begin
            client.status
            return
          rescue HttpError => e
            last_error = e
            sleep 0.15
          end
        end

        raise LaunchError, "Timed out waiting for VLC HTTP interface (#{last_error&.message})"
      end
    end
  end
end
