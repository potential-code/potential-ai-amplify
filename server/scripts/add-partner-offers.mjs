#!/usr/bin/env node
// Adds the four ngb.ai partner offers (as on SMEEP) to AI Amplify's offers:
// each one that is not there yet, matched by slug. An offer that is already
// there is never changed (an admin may have edited it).
//
// Inside the server container (Dokploy terminal), from /app:
//   node scripts/add-partner-offers.mjs           preview: shows what would be added, changes nothing
//   node scripts/add-partner-offers.mjs --apply   adds them
// Locally: cd server && node --env-file=../.env scripts/add-partner-offers.mjs
//
// The changes run in one transaction that ROLLS BACK unless --apply is given,
// so a plain run shows exactly what would change. Needs migration
// 0044_offer_partner_fields (the new server runs it on start).
import pg from 'pg'

const apply = process.argv.slice(2).includes('--apply')

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set.')
  process.exit(1)
}
const line = (s = '') => console.log(s)
const heading = (s) => line(`\n== ${s} ==`)

// The ngb.ai partner offers, as on SMEEP (prices from Rawzaba, 12 Nov 2026;
// SMEEP server/scripts/prod-prep.mjs launch-offers). They send learners to
// ai.potential.com to sign up and start the trial, so they cost no points and
// have no checkout here (price 0, cta_url set). Card art in
// client/public/images/offers/<slug>.svg.
const NGB_SIGNUP_URL = 'https://ai.potential.com/signin'
const PARTNER_OFFERS = [
  {
    slug: 'ngb-ai-chat-agent',
    title: 'AI Customer Service Agent – Chat',
    priceBefore: '$75/month',
    priceLabel: 'From $50/month',
    trialLabel: '1-month free trial',
    ctaLabel: 'Start free trial',
    description:
      'ngb.ai builds AI chatbots trained on your business (products, services, FAQs and policies) so customers get instant, accurate answers any time, while your team focuses on higher-value work.',
    included: [
      'Chatbot trained on your own content (website, FAQs, documents)',
      'Deployment on your website, with optional WhatsApp and social channels',
      'Arabic and English support',
      'Lead capture and hand-over to a human agent when needed',
      'Conversation dashboard and insights',
      'Setup, testing and ongoing improvement',
    ],
    bestFor: 'Businesses handling repeated customer questions, bookings or enquiries.',
  },
  {
    slug: 'ngb-ai-voice-chat-agent',
    title: 'AI Customer Service Agent – Voice + Chat',
    priceBefore: '$299/month',
    priceLabel: 'From $199/month',
    trialLabel: '1-month free trial',
    ctaLabel: 'Start free trial',
    description:
      'Everything in the Chat agent, plus an AI voice agent that answers your business calls. Customers can call or type and get the same accurate answers, day and night.',
    included: [
      'AI agent for phone calls and chat, trained on your own content',
      'Natural voice conversations in Arabic and English',
      'Website chat, with optional WhatsApp and social channels',
      'Lead capture and hand-over to a human agent when needed',
      'Call and conversation dashboard with insights',
      'Setup, testing and ongoing improvement',
    ],
    bestFor: 'Businesses that get a lot of calls as well as messages, such as clinics, salons, restaurants and service companies.',
  },
  {
    slug: 'ngb-ai-digital-twin',
    title: 'AI Digital Twin',
    priceBefore: '$150/month',
    priceLabel: '$99/month',
    trialLabel: '1-month free trial',
    ctaLabel: 'Start free trial',
    description:
      'An AI version of you, trained on your knowledge and way of working. It answers questions and shares your expertise with clients or your team at any time, so you are no longer the bottleneck.',
    included: [
      'AI twin trained on your content, expertise and FAQs',
      'Available by chat on your website or a shared link',
      'Answers in your style, in Arabic and English',
      'Shares your expertise with clients, learners or your team 24/7',
      'Dashboard showing what people ask',
      'Setup and ongoing improvement',
    ],
    bestFor: 'Consultants, coaches, trainers and founders who are asked the same questions again and again.',
  },
  {
    slug: 'ngb-ai-b2b-sales-agent',
    title: 'AI B2B Sales Agent',
    priceBefore: '$3,000/month',
    priceLabel: '$2,500/month',
    trialLabel: null,
    ctaLabel: 'Request a free consultation',
    description:
      'An AI sales agent that finds and qualifies business leads, reaches out on your behalf and books meetings, so your sales team spends its time closing deals.',
    included: [
      'Lead research and qualification against your ideal customer profile',
      'Personalised outreach and follow-ups',
      'Meetings booked straight into your calendar',
      'CRM updates and pipeline reporting',
      'Setup and ongoing optimisation with the ngb.ai team',
    ],
    bestFor: 'B2B companies that want more qualified sales meetings without growing their sales team.',
  },
]

/**
 * Adds each partner offer that isn't there yet, matched by slug. An offer that
 * is already there is left exactly as it is (an admin may have edited it).
 */
async function addPartnerOffers(c) {
  heading('ngb.ai partner offers')
  for (const o of PARTNER_OFFERS) {
    const res = await c.query(
      `insert into offers (title, slug, category, price_label, price_before, price, points_cost, image_url, status,
                           provider, description, included, best_for, trial_label, cta_label, cta_url)
       values ($1, $2, 'AI', $3, $4, 0, 0, $5, 'published', 'ngb.ai', $6, $7, $8, $9, $10, $11)
       on conflict (slug) do nothing
       returning id`,
      [o.title, o.slug, o.priceLabel, o.priceBefore, `/images/offers/${o.slug}.svg`, o.description, o.included, o.bestFor,
       o.trialLabel, o.ctaLabel, NGB_SIGNUP_URL],
    )
    line(res.rows.length
      ? `  added           ${o.slug}: ${o.title}, ${o.priceLabel} (was ${o.priceBefore})${o.trialLabel ? `, ${o.trialLabel}` : ''} → "${o.ctaLabel}"`
      : `  already there   ${o.slug}: left as it is`)
  }
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
try {
  const { rows } = await client.query(
    `select 1 from information_schema.columns where table_schema='public' and table_name='offers' and column_name='cta_url'`,
  )
  if (!rows.length) {
    console.error('offers.cta_url does not exist yet. Deploy first: the new server runs migration 0044_offer_partner_fields on start.')
    process.exitCode = 1
  } else {
    await client.query('begin')
    try {
      await addPartnerOffers(client)
      if (apply) {
        await client.query('commit')
        line('\nadd-partner-offers: APPLIED.')
      } else {
        await client.query('rollback')
        line('\nadd-partner-offers: preview only, nothing was changed. Re-run with --apply to make these changes.')
      }
    } catch (err) {
      await client.query('rollback').catch(() => {})
      throw err
    }
  }
} catch (err) {
  console.error(err.message)
  process.exitCode = 1
} finally {
  await client.end()
}
