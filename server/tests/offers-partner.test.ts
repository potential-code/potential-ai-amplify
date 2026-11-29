import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../db'
import { offers, users } from '../db/schema'
import { startTestServer, stopTestServer, api, createUser, cleanupFixtureUsers, type TestUser } from './helpers'

/**
 * Partner offers (ngb.ai): an offer with a button link (cta_url) shows its own copy,
 * can't be redeemed with points, and the admin can set and clear the new fields
 * without a later edit wiping them.
 */

type Offer = {
  id: string
  title: string
  provider: string | null
  description: string | null
  included: string[] | null
  bestFor: string | null
  trialLabel: string | null
  ctaLabel: string | null
  ctaUrl: string | null
  priceLabel: string
}

let learner: TestUser
let admin: TestUser
const created: string[] = []

beforeAll(async () => {
  await startTestServer()
  learner = await createUser('sme', 'E2E partner learner')
  admin = await createUser('admin', 'E2E partner admin')
  await db.update(users).set({ points: 500 }).where(eq(users.id, learner.id))
})

afterAll(async () => {
  if (created.length) await db.delete(offers).where(inArray(offers.id, created))
  await cleanupFixtureUsers()
  await stopTestServer()
})

const base = {
  title: `E2E partner offer ${crypto.randomUUID().slice(0, 6)}`,
  category: 'AI',
  priceBefore: '$75/month',
  priceLabel: 'From $50/month',
  price: 0,
  pointsCost: 0,
  status: 'published',
}

describe('partner offers', () => {
  let id: string

  it('admin creates one with the partner fields', async () => {
    const res = await api<{ data: Offer }>('POST', '/api/admin/offers', {
      token: admin.token,
      body: {
        ...base,
        provider: 'ngb.ai',
        description: 'An AI agent for your customers.',
        included: ['Trained on your content', 'Arabic and English'],
        bestFor: 'Busy SMEs.',
        trialLabel: '1-month free trial',
        ctaLabel: 'Start free trial',
        ctaUrl: 'https://ai.potential.com/signin',
      },
    })
    expect(res.status).toBe(201)
    id = res.body.data.id
    created.push(id)
    expect(res.body.data.included).toEqual(['Trained on your content', 'Arabic and English'])
  })

  it('learners get the partner fields with the offer', async () => {
    const res = await api<{ data: Offer }>('GET', `/api/offers/${id}`, { token: learner.token })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      provider: 'ngb.ai',
      trialLabel: '1-month free trial',
      ctaLabel: 'Start free trial',
      ctaUrl: 'https://ai.potential.com/signin',
    })
  })

  it("can't be checked out or redeemed with points", async () => {
    const intent = await api<{ error: { code: string } }>('POST', `/api/offers/${id}/payment-intent`, { token: learner.token })
    expect(intent.status).toBe(400)
    expect(intent.body.error.code).toBe('EXTERNAL_OFFER')
    const done = await api<{ error: { code: string } }>('POST', `/api/offers/${id}/complete`, { token: learner.token, body: {} })
    expect(done.status).toBe(400)
    expect(done.body.error.code).toBe('EXTERNAL_OFFER')
  })

  it('an edit that leaves the partner fields out keeps them', async () => {
    const res = await api<{ data: Offer }>('PATCH', `/api/admin/offers/${id}`, { token: admin.token, body: { priceLabel: 'From $55/month' } })
    expect(res.status).toBe(200)
    expect(res.body.data.priceLabel).toBe('From $55/month')
    expect(res.body.data.ctaUrl).toBe('https://ai.potential.com/signin')
    expect(res.body.data.included).toHaveLength(2)
  })

  it('empty values clear them, and the offer is a normal offer again', async () => {
    const res = await api<{ data: Offer }>('PATCH', `/api/admin/offers/${id}`, {
      token: admin.token,
      body: { provider: '', ctaUrl: '', ctaLabel: '', trialLabel: '', included: [] },
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ provider: null, ctaUrl: null, ctaLabel: null, trialLabel: null, included: null })
    const intent = await api('POST', `/api/offers/${id}/payment-intent`, { token: learner.token })
    expect(intent.status).toBe(200)
  })

  it('rejects a button link that is not a web URL', async () => {
    const res = await api('PATCH', `/api/admin/offers/${id}`, { token: admin.token, body: { ctaUrl: 'javascript:alert(1)' } })
    expect(res.status).toBe(422)
  })
})
