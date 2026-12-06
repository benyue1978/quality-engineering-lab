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

function findTokenDeclarationViolations(source: string) {
  const uncommented = source.replace(/\/\*[\s\S]*?\*\//g, '')
  const declarations = Array.from(uncommented.matchAll(/(?:^|[;{}])\s*(border-radius|border-(?:top-left|top-right|bottom-left|bottom-right|start-start|start-end|end-start|end-end)-radius|box-shadow|text-shadow|-webkit-box-shadow)\s*:\s*([^;{}]+)/gim))

  return declarations.flatMap(([, property, rawValue]) => {
    const value = rawValue.trim()
    if (property === 'text-shadow' || property === '-webkit-box-shadow') return [`${property}: ${value}`]
    const tokenPattern = property === 'box-shadow' ? /^var\(\s*(--shadow-[\w-]+)\s*\)$/ : /^var\(\s*(--radius-[\w-]+)\s*\)$/
    const token = value.match(tokenPattern)?.[1]
    const declaredToken = token && themeBlock?.match(new RegExp(`(?:^|\\n)\\s*${token}:`))
    return declaredToken ? [] : [`${property}: ${value}`]
  })
}

const namedColors = new Set(`
  aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond
  blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue
  cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey
  darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue
  dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite
  gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki
  lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
  magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
  mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
  mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum
  powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
  seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen
  steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen
`.trim().split(/\s+/))
const colorFunction = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|device-cmyk)\s*\(/i
const cssColorProperties = /^(?:color|background(?:-[\w-]+)?|border(?:-[\w-]+)?|outline(?:-color)?|text-decoration-color|text-emphasis-color|(?:box|text)-shadow|-webkit-box-shadow|filter|mask|fill|stroke|caret-color|accent-color|column-rule-color|-webkit-tap-highlight-color|--[\w-]+)$/i
const inlineColorProperties = '(?:color|background|backgroundColor|backgroundImage|border|borderColor|borderTopColor|borderRightColor|borderBottomColor|borderLeftColor|borderBlockColor|borderInlineColor|borderBlockStartColor|borderBlockEndColor|borderInlineStartColor|borderInlineEndColor|outline|outlineColor|textDecorationColor|textEmphasisColor|boxShadow|textShadow|WebkitBoxShadow|filter|mask|fill|stroke|caretColor|accentColor|columnRuleColor|WebkitTapHighlightColor)'

function hasLiteralColor(value: string, property: string, inlineStyle = false) {
  const normalized = value.replace(/url\([^)]*\)|var\(\s*--[\w-]+/gi, '')
  const hasNamedColor = Array.from(normalized.matchAll(/\b[a-z]+\b/gi)).some(([word]) => namedColors.has(word.toLowerCase()))
  return /#[\da-f]{3,8}\b/i.test(normalized) || colorFunction.test(normalized) || ((inlineStyle || cssColorProperties.test(property)) && hasNamedColor)
}

function hasInterpolatedLiteralColor(expression: string, property: string) {
  for (const match of expression.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    const before = expression.slice(0, start)
    const after = expression.slice(end)
    if (/(?:===|!==|==|!=)\s*$/.test(before) || /^\s*(?:===|!==|==|!=)/.test(after)) continue
    if (hasLiteralColor(match[0].slice(1, -1), property, true)) return true
  }
  return false
}

function findLiteralColorViolations(source: string, sourceType: 'css' | 'tsx') {
  if (sourceType === 'css') {
    const uncommented = source.replace(/\/\*[\s\S]*?\*\//g, '')
    return Array.from(uncommented.matchAll(/(?:^|[;{}])\s*([\w-]+)\s*:\s*([^;{}]+)/gim))
      .flatMap(([, property, value]) => hasLiteralColor(value, property) ? [`${property}: ${value.trim()}`] : [])
  }

  const violations: string[] = []
  const styleObjects = source.matchAll(/\bstyle\s*=\s*\{\s*\{([\s\S]*?)\}\s*\}/g)
  for (const [, style] of styleObjects) {
    const declarations = style.matchAll(new RegExp(`\\b(${inlineColorProperties})\\s*:\\s*(['"\x60])([\\s\\S]*?)\\2`, 'g'))
    for (const [, property, quote, value] of declarations) {
      const interpolations = Array.from(value.matchAll(/\$\{([\s\S]*?)\}/g), ([, expression]) => expression)
      const staticValue = value.replace(/\$\{[\s\S]*?\}/g, ' ')
      const dynamicValueHasLiteral = interpolations.some((expression) => hasInterpolatedLiteralColor(expression, property))
      if (hasLiteralColor(staticValue, property, true) || (quote === '\x60' && dynamicValueHasLiteral)) {
        violations.push(`${property}: ${value}`)
      }
    }
  }
  return violations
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
  const uncommentedStyles = componentStyles.replace(/\/\*[\s\S]*?\*\//g, '')

  expect(uncommentedStyles).not.toMatch(/#[\da-fA-F]{3,8}\b/)
  expect(uncommentedStyles).not.toMatch(colorFunction)
  expect(findLiteralColorViolations(componentStyles, 'css')).toEqual([])
  expect(findTokenDeclarationViolations(uncommentedStyles)).toEqual([])
  expect(uncommentedStyles).not.toMatch(/\bdrop-shadow\s*\(/i)
  const inlineStyleViolations = readTsxFiles(sourceDirectory).flatMap(({ path, source }) =>
    findLiteralColorViolations(source, 'tsx').map((violation) => `${path}: ${violation}`),
  )
  expect(inlineStyleViolations).toEqual([])
})

test('rejects mixed or literal radius and shadow declarations in every layout', () => {
  const forbiddenDeclarations = [
    '.card { border-radius: var(--radius-control) 2px; }',
    '.card { border-radius: 4px; }',
    '.card { border-top-left-radius: 4px; }',
    '.card { border-radius: var(--radius-unknown); }',
    '.card { box-shadow: var(--shadow-overlay), 0 0 2px black; }',
    '.card { box-shadow: var(--shadow-overlay) 0 0 2px black; }',
    '.card { box-shadow: var(--shadow-unknown); }',
    '.card { text-shadow: 0 1px 2px black; }',
    '.card { -webkit-box-shadow: var(--shadow-overlay), 0 0 2px black; }',
    '.card { border-radius:\n  4px; }',
  ]
  const approvedDeclarations = [
    '.card { border-radius: var(--radius-control); }',
    '.card { border-top-left-radius: var(--radius-control); }',
    '.card { box-shadow: var(--shadow-overlay); }',
    '.card {\n  border-radius: var(--radius-control);\n}',
    '.card { /* text-shadow: red; drop-shadow(0 0 2px #fff) */ border-radius: var(--radius-control); }',
  ]

  for (const declaration of forbiddenDeclarations) {
    expect(findTokenDeclarationViolations(declaration), declaration).not.toEqual([])
  }
  for (const declaration of approvedDeclarations) {
    expect(findTokenDeclarationViolations(declaration), declaration).toEqual([])
  }
})

test('rejects literal colors in CSS declarations and JSX inline styles', () => {
  const forbiddenCss = [
    '.card { color: red; }',
    '.card { color: color(display-p3 1 0 0); }',
    '.card { background: hwb(0 0% 0%); }',
    '.card { border-color: #fff; }',
    '.card { border: 1px solid #f00; }',
    '.card { outline: 1px solid rgb(0 0 0); }',
    '.card { --override: #fff; }',
    '.card { color: var(--color-brand, #fff); }',
    '.card { border: 1px solid red; }',
  ]
  const approvedCss = [
    '.card { color: var(--color-brand); }',
    '.card { background: transparent; }',
    '.card { color: var(--color-brand) /* red */; }',
  ]
  const forbiddenTsx = [
    '<div style={{ color: \'#f00\' }} />',
    '<div style={{ color: \'red\' }} />',
    '<div style={{ background: "red" }} />',
    '<div style={ { color: "red" } } />',
    '<div style={{ color: `red` }} />',
    '<div style={{ borderTopColor: "red" }} />',
    '<div style={{ borderInlineEndColor: "blue" }} />',
    '<div style={{ color: `\nred\n` }} />',
    '<div style={{ color: `${tone === "red" ? "red" : "var(--color-ink)"}` }} />',
    '<div style={{ color: `${tone === red ? "#f00" : "var(--color-ink)"}` }} />',
    '<div style={{ color: `${tone ===\n "red" ?\n "#f00" : "var(--color-ink)"}` }} />',
  ]
  const approvedTsx = [
    '<div style={{ color: \'var(--color-brand)\' }} />',
    '<div style={{ color: `${tone === "red" ? "var(--color-brand)" : "var(--color-ink)"}` }} />',
    '<div style={{ color: `${tone === red ? "var(--color-brand)" : "var(--color-ink)"}` }} />',
    '<div style={{ color: `${tone ===\n "red" ?\n "var(--color-brand)" : "var(--color-ink)"}` }} />',
  ]

  for (const source of forbiddenCss) expect(findLiteralColorViolations(source, 'css'), source).not.toEqual([])
  for (const source of approvedCss) expect(findLiteralColorViolations(source, 'css'), source).toEqual([])
  for (const source of forbiddenTsx) expect(findLiteralColorViolations(source, 'tsx'), source).not.toEqual([])
  for (const source of approvedTsx) expect(findLiteralColorViolations(source, 'tsx'), source).toEqual([])
})

test('does not use default or arbitrary Tailwind color, radius, or shadow utilities', () => {
  const defaultColors = '(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}'
  const borderUtilities = 'border(?:-(?:[xytrblse]))?'
  const roundedUtilities = 'rounded(?:-(?:[trbl]|[trbl]{2}|[se]|[se]{2}))?'
  const colorUtilities = `(?:bg|text|${borderUtilities}|outline|ring|fill|stroke|decoration|accent|caret|placeholder|divide|shadow|inset-shadow|drop-shadow|text-shadow)-(?:${defaultColors}|(?:black|white|transparent|current))`
  const shadowUtilities = '(?:shadow|inset-shadow|drop-shadow|text-shadow)(?:-(?:none|2?xs|sm|md|lg|xl|2xl|inner))?'
  const radiusUtilities = `${roundedUtilities}(?:-(?:none|xs|sm|md|lg|xl|[2-5]?xl|full))?`
  const arbitraryUtilities = `(?:bg|text|${borderUtilities}|outline|ring|fill|stroke|decoration|accent|caret|placeholder|divide|${roundedUtilities}|shadow|inset-shadow|drop-shadow|text-shadow)-(?:\\[[^\\]]+\\]|\\(--[^)]+\\))`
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
    ['border-t', 'red', '500'].join('-'),
    ['border-l', '[#006C66]'].join('-'),
    ['rounded-t', 'lg'].join('-'),
    ['rounded-tr', '[12px]'].join('-'),
  ]
  const approvedExamples = [
    ['bg', 'brand'].join('-'),
    ['text', 'ink', 'muted'].join('-'),
    ['rounded', 'control'].join('-'),
    ['rounded-t', 'control'].join('-'),
    ['border-t', 'brand'].join('-'),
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
