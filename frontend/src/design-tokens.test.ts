import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const frontendDirectory = resolve(sourceDirectory, '..')
const repositoryDirectory = resolve(frontendDirectory, '..')
const stylesheet = readFileSync(resolve(sourceDirectory, 'styles.css'), 'utf8')
const designSystem = readFileSync(resolve(repositoryDirectory, 'DESIGN.md'), 'utf8')
const themeBlock = stylesheet.match(/@theme\s+static\s*\{[\s\S]*?\n\}/)?.[0]

function readTsxFiles(directory: string): Array<{ path: string; source: string }> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) return readTsxFiles(path)
    if (!entry.isFile() || !entry.name.endsWith('.tsx')) return []
    return [{ path, source: readFileSync(path, 'utf8') }]
  })
}

test('resets Tailwind color, radius, and shadow defaults', () => {
  expect(themeBlock, 'styles.css must have one static Tailwind theme block').toBeDefined()
  expect(Array.from(stylesheet.matchAll(/@theme\s+static\s*\{/g))).toHaveLength(1)
  expect(themeBlock).toContain('--color-*: initial;')
  expect(themeBlock).toContain('--radius-*: initial;')
  expect(themeBlock).toContain('--shadow-*: initial;')
  expect(themeBlock).toContain('--inset-shadow-*: initial;')
  expect(themeBlock).toContain('--drop-shadow-*: initial;')
  expect(themeBlock).toContain('--text-shadow-*: initial;')
})

test('imports Tailwind theme and utilities without Preflight', () => {
  expect(stylesheet).toContain('@import "tailwindcss/theme.css" layer(theme);')
  expect(stylesheet).toContain('@import "tailwindcss/utilities.css" layer(utilities);')
  expect(stylesheet).not.toContain('tailwindcss/preflight.css')
})

test('defines every documented color token with its approved value', () => {
  expect(themeBlock, 'styles.css must define the documented Tailwind theme').toBeDefined()
  const colorTokens = Array.from(designSystem.matchAll(/\|\s*`(--color-[\w-]+)`\s*\|\s*`(#[\da-fA-F]{6})`\s*\|/g))

  expect(colorTokens.length, 'DESIGN.md must contain semantic color tokens').toBeGreaterThan(0)
  for (const [, token, value] of colorTokens) {
    expect(themeBlock).toContain(`${token}: ${value};`)
  }

  const designTokens = [
    ...Array.from(designSystem.matchAll(/\|\s*`(--radius-[\w-]+)`\s*\|\s*`([^`]+)`\s*\|/g)),
    ...Array.from(designSystem.matchAll(/\|\s*`(--shadow-[\w-]+)`\s*\|\s*`([^`]+)`\s*\|/g)),
  ]
  expect(designTokens.length, 'DESIGN.md must contain semantic radius and shadow tokens').toBeGreaterThan(0)
  for (const [, token, value] of designTokens) {
    expect(themeBlock).toContain(`${token}: ${value};`)
  }
})

test('keeps literal colors, radii, and shadows inside the theme block', () => {
  expect(themeBlock, 'styles.css must define its theme before component styles').toBeDefined()
  const componentStyles = stylesheet.replace(themeBlock!, '')

  expect(componentStyles).not.toMatch(/#[\da-fA-F]{3,8}\b/)
  expect(componentStyles).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch)\s*\(/i)
  expect(componentStyles).not.toMatch(/^\s*border-radius\s*:(?!\s*var\(--radius-)/m)
  expect(componentStyles).not.toMatch(/^\s*box-shadow\s*:(?!\s*var\(--shadow-)/m)
  expect(componentStyles).not.toMatch(/^\s*(?:text-shadow|-webkit-box-shadow)\s*:/m)
  expect(componentStyles).not.toMatch(/\bdrop-shadow\s*\(/i)
})

test('does not use default or arbitrary Tailwind color, radius, or shadow utilities', () => {
  const defaultColors = '(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}'
  const colorUtilities = `(?:bg|text|border|outline|ring|fill|stroke|decoration|accent|caret|placeholder|divide|shadow|inset-shadow|drop-shadow|text-shadow)-(?:${defaultColors}|(?:black|white|transparent|current))`
  const shadowUtilities = '(?:shadow|inset-shadow|drop-shadow|text-shadow)(?:-(?:none|2?xs|sm|md|lg|xl|2xl|inner))?'
  const radiusUtilities = 'rounded(?:-(?:none|xs|sm|md|lg|xl|[2-5]?xl|full))?'
  const arbitraryUtilities = '(?:bg|text|border|outline|ring|fill|stroke|decoration|accent|caret|placeholder|divide|rounded|shadow|inset-shadow|drop-shadow|text-shadow)-(?:\\[[^\\]]+\\]|\\(--[^)]+\\))'
  const disallowedUtility = new RegExp(`\\b(?:(?:${colorUtilities}|${shadowUtilities}|${radiusUtilities})(?![\\w-])|${arbitraryUtilities})`)
  const forbiddenExamples = [
    ['bg', 'red', '500'].join('-'),
    ['hover', ['text', 'white'].join('-')].join(':'),
    ['rounded', '4xl'].join('-'),
    ['shadow', '2xs'].join('-'),
    ['inset', 'shadow', 'xs'].join('-'),
    ['drop', 'shadow', 'md'].join('-'),
    ['text', 'shadow', 'lg'].join('-'),
    ['bg', '[#006C66]'].join('-'),
    ['rounded', '(--radius-control)'].join('-'),
  ]
  const approvedExamples = [
    ['bg', 'brand'].join('-'),
    ['text', 'ink', 'muted'].join('-'),
    ['rounded', 'control'].join('-'),
    ['shadow', 'overlay'].join('-'),
  ]

  for (const example of forbiddenExamples) expect(example).toMatch(disallowedUtility)
  for (const example of approvedExamples) expect(example).not.toMatch(disallowedUtility)

  const violations = readTsxFiles(sourceDirectory).flatMap(({ path, source }) => {
    const violation = source.match(disallowedUtility)
    return violation ? [`${path}: ${violation[0]}`] : []
  })

  expect(violations).toEqual([])
})
