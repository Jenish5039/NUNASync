# frozen_string_literal: true

require 'fiddle'
require 'rbconfig'

module NunaSync
  module Vlc
    # Discovers libvlc and libX11 shared libraries across Linux distributions.
    class LibraryLocator
      LIBVLC_CANDIDATES = [
        'libvlc.so.5',
        '/usr/lib64/libvlc.so.5',
        '/usr/lib/x86_64-linux-gnu/libvlc.so.5',
        '/usr/lib/aarch64-linux-gnu/libvlc.so.5',
        '/usr/lib/libvlc.so.5'
      ].freeze

      LIBX11_CANDIDATES = [
        'libX11.so.6',
        '/usr/lib64/libX11.so.6',
        '/usr/lib/x86_64-linux-gnu/libX11.so.6',
        '/usr/lib/aarch64-linux-gnu/libX11.so.6',
        '/usr/lib/libX11.so.6'
      ].freeze

      def self.linux?(host_os: RbConfig::CONFIG['host_os'])
        host_os.to_s.downcase.include?('linux')
      end

      def self.find_libvlc(env: ENV, file_exists: File.method(:file?), loader: Fiddle.method(:dlopen))
        locate_library(
          override: env['NUNASYNC_LIBVLC_PATH'],
          candidates: LIBVLC_CANDIDATES,
          file_exists: file_exists,
          loader: loader
        )
      end

      def self.find_libx11(env: ENV, file_exists: File.method(:file?), loader: Fiddle.method(:dlopen))
        locate_library(
          override: env['NUNASYNC_LIBX11_PATH'],
          candidates: LIBX11_CANDIDATES,
          file_exists: file_exists,
          loader: loader
        )
      end

      def self.embedded_supported?(env: ENV, host_os: RbConfig::CONFIG['host_os'])
        return false unless linux?(host_os: host_os)
        return false if env['DISPLAY'].to_s.strip.empty?

        !find_libvlc(env: env).nil? && !find_libx11(env: env).nil?
      end

      def self.locate_library(override:, candidates:, file_exists:, loader:)
        trimmed = override&.strip
        if trimmed && !trimmed.empty?
          return trimmed if file_exists.call(trimmed)

          return nil
        end

        candidates.each do |candidate|
          if candidate.start_with?('/')
            next unless file_exists.call(candidate)
          end

          begin
            handle = loader.call(candidate)
            handle.close if handle.respond_to?(:close)
            return candidate
          rescue Fiddle::DLError
            next
          end
        end

        nil
      end
      private_class_method :locate_library
    end
  end
end
