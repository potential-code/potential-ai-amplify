import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import path from 'node:path'
import { inArray } from 'drizzle-orm'
import { db } from '../db'
import { offers } from '../db/schema'

/**
 * scripts/add-partner-offers.mjs: adds the four ngb.ai partner offers that are missing,
 * matched by slug, previews unless --apply, and never changes an offer that
 * is already there. Run the way it is run in the server container (node, in
 * the server folder).
 */

const serverDir = path.resolve(import.meta.dir, '..')
const SLUGS = ['ngb-ai-chat-agent', 'ngb-ai-voice-chat-agent', 'ngb-ai-digital-twin', 'ngb-ai-b2b-sales-agent']

function run(apply: boolean) {
  const out = Bun.spawnSync(['node', 'scripts/add-partner-offers.mjs', ...(apply ? ['--apply'] : [])], {
    cwd: serverDir,
    env: { ...process.env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { code: out.exitCode, stdout: out.stdout.toString(), stderr: out.stderr.toString() }
}

const partnerRows = () => db.select().from(offers).where(inArray(offers.slug, SLUGS))

let before: string[] = []
const added: string[] = []

beforeAll(async () => {
  before = (await partnerRows()).map((o) => o.slug)
})

afterAll(async () => {
  // Only the rows this test added go; any that were there before stay.
  if (added.length) await db.delete(offers).where(inArray(offers.slug, added))
})

describe('partner offers data script', () => {
  it('previews by default and changes nothing', async () => {
    const res = run(false)
    expect(res.code).toBe(0)
    expect(res.stdout).toContain('preview only')
    for (const slug of SLUGS) expect(res.stdout).toContain(slug)
    expect((await partnerRows()).map((o) => o.slug).sort()).toEqual([...before].sort())
  })

  it('adds the missing ones with --apply, as partner offers', async () => {
    const res = run(true)
    expect(res.code).toBe(0)
    expect(res.stdout).toContain('APPLIED')
    const rows = await partnerRows()
    added.push(...rows.map((o) => o.slug).filter((s) => !before.includes(s)))
    expect(rows.map((o) => o.slug).sort()).toEqual([...SLUGS].sort())
    for (const o of rows.filter((r) => added.includes(r.slug))) {
      expect(o).toMatchObject({ category: 'AI', price: 0, pointsCost: 0, status: 'published', provider: 'ngb.ai', ctaUrl: 'https://ai.potential.com/signin' })
      expect(o.imageUrl).toBe(`/images/offers/${o.slug}.svg`)
      expect(o.included?.length).toBeGreaterThan(3)
    }
    const b2b = rows.find((o) => o.slug === 'ngb-ai-b2b-sales-agent')!
    if (added.includes(b2b.slug)) expect(b2b).toMatchObject({ priceLabel: '$2,500/month', trialLabel: null, ctaLabel: 'Request a free consultation' })
  })

  it('never overwrites an offer that is already there', async () => {
    const [first] = await db.select().from(offers).where(inArray(offers.slug, added.length ? added : SLUGS)).limit(1)
    const editedTitle = `${first!.title} (edited)`
    await db.update(offers).set({ title: editedTitle }).where(inArray(offers.id, [first!.id]))
    try {
      const res = run(true)
      expect(res.code).toBe(0)
      expect(res.stdout).not.toContain('added ')
      expect(res.stdout.match(/already there/g)?.length).toBe(4)
      const [after] = await db.select().from(offers).where(inArray(offers.id, [first!.id]))
      expect(after!.title).toBe(editedTitle)
    } finally {
      await db.update(offers).set({ title: first!.title }).where(inArray(offers.id, [first!.id]))
    }
  })
})
