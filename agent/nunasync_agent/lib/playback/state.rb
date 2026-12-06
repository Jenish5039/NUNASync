# frozen_string_literal: true

module NunaSync
  module Playback
    # Normalized snapshot of VLC playback state (embedded libvlc or external HTTP VLC).
    class State
      VALID_STATES = %w[playing paused stopped].freeze

      attr_reader :status, :time_sec, :length_sec, :position, :rate, :vlc_running,
                  :embedded, :volume, :muted, :observed_at

      def initialize(
        status:,
        time_sec:,
        length_sec:,
        position:,
        rate:,
        vlc_running:,
        observed_at:,
        embedded: false,
        volume: 100,
        muted: false
      )
        @status = VALID_STATES.include?(status) ? status : 'stopped'
        @time_sec = [time_sec.to_i, 0].max
        @length_sec = [length_sec.to_i, 0].max
        @position = [[position.to_f, 0.0].max, 1.0].min
        @rate = rate.to_f.positive? ? rate.to_f : 1.0
        @vlc_running = !!vlc_running
        @embedded = !!embedded
        @volume = [[volume.to_i, 0].max, 100].min
        @muted = !!muted
        @observed_at = observed_at
      end

      def self.from_vlc_status(
        raw,
        vlc_running: true,
        embedded: false,
        observed_at: Process.clock_gettime(Process::CLOCK_MONOTONIC)
      )
        raw_vol = raw['volume']
        normalized_vol =
          if embedded
            raw_vol.nil? ? 100 : raw_vol.to_i
          elsif raw_vol.nil?
            100
          else
            # VLC HTTP reports 0..256 for 0..100% (up to 512 for 200%).
            ((raw_vol.to_f / 256.0) * 100.0).round.clamp(0, 100)
          end

        new(
          status: raw['state'].to_s,
          time_sec: raw['time'],
          length_sec: raw['length'],
          position: raw['position'],
          rate: raw['rate'] || 1.0,
          vlc_running: vlc_running,
          embedded: embedded,
          volume: normalized_vol,
          muted: raw.key?('muted') ? !!raw['muted'] : (normalized_vol.zero?),
          observed_at: observed_at
        )
      end

      def self.idle
        new(
          status: 'stopped',
          time_sec: 0,
          length_sec: 0,
          position: 0.0,
          rate: 1.0,
          vlc_running: false,
          embedded: false,
          volume: 100,
          muted: false,
          observed_at: Process.clock_gettime(Process::CLOCK_MONOTONIC)
        )
      end

      def ==(other)
        other.is_a?(State) &&
          status == other.status &&
          time_sec == other.time_sec &&
          length_sec == other.length_sec &&
          vlc_running == other.vlc_running &&
          embedded == other.embedded &&
          volume == other.volume &&
          muted == other.muted
      end

      def to_h
        {
          vlc_running: @vlc_running,
          embedded: @embedded,
          status: @status,
          time_sec: @time_sec,
          length_sec: @length_sec,
          position: @position.round(6),
          rate: @rate,
          volume: @volume,
          muted: @muted
        }
      end
    end

    # Detects when a user interacts directly with VLC (outside NUNASync UI commands).
    class ChangeDetector
      PLAYING_SEEK_THRESHOLD_SEC = 2.5
      PAUSED_SEEK_THRESHOLD_SEC = 1.0

      def initialize
        @suppress_until = 0.0
      end

      def suppress_for(seconds, now: Process.clock_gettime(Process::CLOCK_MONOTONIC))
        @suppress_until = [now + seconds, @suppress_until].max
      end

      def detect(previous, current)
        return [] if previous.nil? || !previous.vlc_running || !current.vlc_running
        return [] if current.observed_at < @suppress_until

        events = []

        if previous.status != current.status
          case current.status
          when 'playing'
            events << { type: 'play', time_sec: current.time_sec }
          when 'paused'
            events << { type: 'pause', time_sec: current.time_sec }
          end
        end

        if seek_detected?(previous, current)
          events << { type: 'seek', time_sec: current.time_sec }
        end

        events
      end

      private

      def seek_detected?(previous, current)
        elapsed = [current.observed_at - previous.observed_at, 0.0].max
        if previous.status == 'playing' && current.status == 'playing'
          expected_time = previous.time_sec + (elapsed * current.rate)
          (current.time_sec - expected_time).abs >= PLAYING_SEEK_THRESHOLD_SEC
        else
          (current.time_sec - previous.time_sec).abs >= PAUSED_SEEK_THRESHOLD_SEC
        end
      end
    end
  end
end
