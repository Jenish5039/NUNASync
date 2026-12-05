# frozen_string_literal: true

require 'rbconfig'

module NunaSync
  module Vlc
    class VlcNotFoundError < StandardError; end

    # Discovers the local VLC executable path across supported operating systems.
    class Locator
      LINUX_CANDIDATES = [
        '/usr/bin/vlc',
        '/usr/local/bin/vlc',
        '/snap/bin/vlc'
      ].freeze

      WINDOWS_CANDIDATES = [
        'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
        'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe'
      ].freeze

      MACOS_CANDIDATES = [
        '/Applications/VLC.app/Contents/MacOS/VLC'
      ].freeze

      def self.locate(
        env: ENV,
        host_os: RbConfig::CONFIG['host_os'],
        file_exists: File.method(:executable?),
        path_finder: method(:find_in_path)
      )
        override = env['NUNASYNC_VLC_PATH']&.strip
        if override && !override.empty?
          return override if file_exists.call(override)

          raise VlcNotFoundError, "NUNASYNC_VLC_PATH does not point to an executable VLC binary: #{override}"
        end

        os = normalize_os(host_os)
        candidates = candidate_paths(os, env, path_finder)
        found = candidates.find { |candidate| candidate && file_exists.call(candidate) }
        return found if found

        raise VlcNotFoundError, install_hint(os)
      end

      def self.normalize_os(host_os)
        case host_os.to_s.downcase
        when /mswin|mingw|cygwin/
          :windows
        when /darwin/
          :darwin
        else
          :linux
        end
      end

      def self.candidate_paths(os, env, path_finder)
        case os
        when :windows
          [path_finder.call('vlc.exe', env), *WINDOWS_CANDIDATES]
        when :darwin
          home_app = env['HOME'] ? File.join(env['HOME'], 'Applications/VLC.app/Contents/MacOS/VLC') : nil
          [*MACOS_CANDIDATES, home_app, path_finder.call('vlc', env)].compact
        else
          [path_finder.call('vlc', env), *LINUX_CANDIDATES]
        end
      end

      def self.find_in_path(binary_name, env)
        path_env = env['PATH'].to_s
        return nil if path_env.empty?

        separator = binary_name.end_with?('.exe') ? ';' : File::PATH_SEPARATOR
        path_env.split(separator).each do |dir|
          next if dir.empty?

          candidate = File.join(dir, binary_name)
          return candidate if File.executable?(candidate) && !File.directory?(candidate)
        end
        nil
      end

      def self.install_hint(os)
        case os
        when :windows
          'VLC executable not found. Install VLC for Windows or set NUNASYNC_VLC_PATH.'
        when :darwin
          'VLC.app not found in /Applications. Install VLC for macOS or set NUNASYNC_VLC_PATH.'
        else
          'VLC executable not found. Install VLC (e.g. `sudo dnf install vlc` or `sudo apt install vlc`) or set NUNASYNC_VLC_PATH.'
        end
      end
      private_class_method :normalize_os, :candidate_paths, :find_in_path, :install_hint
    end
  end
end
