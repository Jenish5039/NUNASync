# frozen_string_literal: true

$LOAD_PATH.unshift(File.expand_path('../lib', __dir__))
require 'nunasync_agent'

module NunaTest
  class AssertionError < StandardError; end

  @suites = []

  def self.register(klass)
    @suites << klass
  end

  def self.run_all
    passed = 0
    failed = 0

    @suites.each do |suite_klass|
      suite = suite_klass.new
      methods = suite_klass.instance_methods(false).grep(/\Atest_/)
      methods.each do |method_name|
        suite.setup if suite.respond_to?(:setup)
        begin
          suite.public_send(method_name)
          passed += 1
          puts "  PASS #{suite_klass}##{method_name}"
        rescue StandardError => e
          failed += 1
          warn "  FAIL #{suite_klass}##{method_name}: #{e.class}: #{e.message}"
          warn e.backtrace.first(5).map { |line| "    #{line}" }.join("\n")
        ensure
          suite.teardown if suite.respond_to?(:teardown)
        end
      end
    end

    puts "\nRuby tests: #{passed} passed, #{failed} failed"
    exit(1) if failed.positive?
  end

  module Assertions
    def assert(condition, message = 'Expected condition to be truthy')
      raise AssertionError, message unless condition
    end

    def refute(condition, message = 'Expected condition to be falsy')
      raise AssertionError, message if condition
    end

    def assert_equal(expected, actual, message = nil)
      return if expected == actual

      raise AssertionError, message || "Expected #{expected.inspect}, got #{actual.inspect}"
    end

    def assert_raises(error_class)
      yield
    rescue error_class => e
      return e
    rescue StandardError => e
      raise AssertionError, "Expected #{error_class}, got #{e.class}: #{e.message}"
    else
      raise AssertionError, "Expected #{error_class} to be raised, but nothing was raised"
    end
  end
end
