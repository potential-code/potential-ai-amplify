import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { CONTACT_EMAIL } from '../../shared/contact'
import { BRAND } from '../mail/brand'
import { AI_AMPLIFY_PLATFORM_KNOWLEDGE } from '../../shared/anna/knowledge'

/**
 * Every contact address learners, mentors, partners and visitors see on AI Amplify
 * is maya@potential.org (Mamoon, 29 Nov 2026), read from shared/contact.ts.
 * No source keeps a @potential.com contact address except the ones below.
 */
const ROOT = path.resolve(import.meta.dir, '../..')

/** @potential.com addresses deliberately kept, and why. */
const KEPT: Record<string, string> = {
  // Seed course 116 unit: "Special SME Offer: Custom AI Agentic Tools", a sales
  // lead to Potential.com's commercial team, not the platform contact.
  'rawzaba@potential.com': 'course-116 seed offer link (Potential.com sales)',
}

const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build', '.turbo', 'coverage'])
const EXTS = /\.(ts|tsx|js|mjs|cjs|jsx|json|hbs|html|txt|md|css)$/
const SELF = path.relative(ROOT, import.meta.path)

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (EXTS.test(name)) out.push(full)
  }
  return out
}

describe('platform contact address', () => {
  test('is maya@potential.org, from the one constant', () => {
    expect(CONTACT_EMAIL).toBe('maya@potential.org')
    expect(BRAND.contactEmail).toBe(CONTACT_EMAIL)
    expect(AI_AMPLIFY_PLATFORM_KNOWLEDGE).toContain(`### Contact\n- ${CONTACT_EMAIL}`)
  })

  test('no @potential.com contact address is left in client, server or shared source', () => {
    const found: string[] = []
    for (const dir of ['client', 'server', 'shared']) {
      for (const file of walk(path.join(ROOT, dir))) {
        const rel = path.relative(ROOT, file)
        if (rel === SELF) continue
        const text = readFileSync(file, 'utf8')
        for (const m of text.matchAll(/[\w.+-]+@potential\.com\b/gi)) {
          if (!(m[0].toLowerCase() in KEPT)) found.push(`${rel}: ${m[0]}`)
        }
      }
    }
    expect(found).toEqual([])
  })
})
