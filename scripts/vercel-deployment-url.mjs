import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function deploymentUrlFromCliOutput(output) {
  const trimmedOutput = output.trim()
  let candidate = trimmedOutput

  try {
    const result = JSON.parse(trimmedOutput)
    candidate = result?.deployment?.url ?? result?.url
  } catch {
    // Older CLI output is the deployment URL itself.
  }

  if (typeof candidate !== 'string') {
    throw new Error('Vercel CLI did not return a deployment URL')
  }

  let url
  try {
    url = new URL(candidate)
  } catch {
    throw new Error('Vercel CLI did not return a valid deployment URL')
  }

  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || !url.hostname.endsWith('.vercel.app')
  ) {
    throw new Error('Vercel CLI did not return a valid deployment URL')
  }

  return url.href
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let output = ''
  for await (const chunk of process.stdin) output += chunk
  process.stdout.write(`${deploymentUrlFromCliOutput(output)}\n`)
}
