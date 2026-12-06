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
