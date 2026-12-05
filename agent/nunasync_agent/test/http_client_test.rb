# frozen_string_literal: true

require 'base64'
require 'socket'
require_relative 'test_helper'

class HttpClientTest
  include NunaTest::Assertions

  def test_refuses_non_localhost_host
    assert_raises(ArgumentError) do
      NunaSync::Vlc::HttpClient.new(port: 8080, password: 'secret', host: '0.0.0.0')
    end
  end

  def test_encodes_spaces_and_special_characters_in_file_uri
    uri = NunaSync::Vlc::HttpClient.path_to_file_uri('/home/zane/Movies/My Film #1 (2026).mkv')
    assert_equal 'file:///home/zane/Movies/My%20Film%20%231%20%282026%29.mkv', uri
  end

  def test_sends_basic_auth_and_parses_status_json
    server = TCPServer.new('127.0.0.1', 0)
    port = server.addr[1]
    received_request = nil

    server_thread = Thread.new do
      client = server.accept
      lines = []
      while (line = client.gets)
        break if line == "\r\n"

        lines << line.chomp
      end
      received_request = lines
      body = '{"state":"paused","time":15,"length":200,"position":0.075}'
      client.write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}")
      client.close
    end

    vlc_client = NunaSync::Vlc::HttpClient.new(port: port, password: 'top-secret-password')
    status = vlc_client.seek(15)
    server_thread.join(2)

    assert_equal 'paused', status['state']
    assert_equal 15, status['time']
    assert_equal 'GET /requests/status.json?command=seek&val=15 HTTP/1.1', received_request.first

    expected_auth = "Authorization: Basic #{Base64.strict_encode64(':top-secret-password')}"
    assert(received_request.include?(expected_auth), "Expected Basic auth header #{expected_auth}")
  ensure
    server&.close
  end

  def test_load_file_paused_waits_for_async_open_and_enforces_pause
    server = TCPServer.new('127.0.0.1', 0)
    port = server.addr[1]
    commands_seen = []

    server_thread = Thread.new do
      4.times do
        client = server.accept
        req_line = client.gets.to_s.chomp
        while (line = client.gets)
          break if line == "\r\n"
        end
        commands_seen << req_line

        payload =
          if req_line.include?('command=pl_empty') || req_line.include?('command=in_play')
            '{"state":"stopped","time":0,"length":0,"position":0}'
          elsif req_line.include?('command=pl_forcepause')
            '{"state":"paused","time":0,"length":120,"position":0}'
          else
            '{"state":"playing","time":0,"length":120,"position":0}'
          end

        client.write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: #{payload.bytesize}\r\nConnection: close\r\n\r\n#{payload}")
        client.close
      end
    end

    vlc_client = NunaSync::Vlc::HttpClient.new(port: port, password: 'pw')
    result = vlc_client.load_file_paused('/tmp/demo.mp4', wait_timeout_sec: 1.0)
    server_thread.join(2)

    assert_equal 'paused', result['state']
    assert_equal 120, result['length']
    assert(commands_seen.any? { |c| c.include?('command=pl_forcepause') }, 'Expected pl_forcepause after playing state')
  ensure
    server&.close
  end
end

NunaTest.register(HttpClientTest)
NunaTest.run_all if $PROGRAM_NAME == __FILE__
