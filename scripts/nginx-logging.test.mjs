import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const config = await readFile(new URL('../frontend/nginx.conf', import.meta.url), 'utf8')

test('access logs preserve the original request path and omit query values', () => {
  assert.match(config, /map\s+\$request_uri\s+\$request_path_without_query\s*\{/u)

  const logFormat = config.match(/log_format\s+request_without_query\s+([\s\S]*?);/u)?.[1]
  assert.ok(logFormat, 'the query-free access log format is declared')
  assert.match(logFormat, /\$request_path_without_query/u)
  assert.doesNotMatch(logFormat, /\$(?:uri|request)(?:\W|$)/u)
})

test('API access logs retain upstream diagnostics while API error logs cannot expose queries', () => {
  const apiLocation = config.match(/location\s+\/api\/\s*\{([\s\S]*?)\n\s*\}/u)?.[1]
  assert.ok(apiLocation, 'the API proxy location is declared')
  assert.match(apiLocation, /error_log\s+\/dev\/null\s+emerg\s*;/u)

  const logFormat = config.match(/log_format\s+request_without_query\s+([\s\S]*?);/u)?.[1]
  assert.ok(logFormat, 'the query-free access log format is declared')
  assert.match(logFormat, /\$upstream_addr/u)
  assert.match(logFormat, /\$upstream_status/u)
  assert.match(logFormat, /\$upstream_response_time/u)
})
