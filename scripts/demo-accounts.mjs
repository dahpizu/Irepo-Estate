// Create (or disable) one demo login per staff role, for testing each portal.
//
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/demo-accounts.mjs create
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/demo-accounts.mjs disable
//
// The service role key is in Supabase: Project Settings -> API Keys.
// Never commit it or put it in a VITE_ variable.
//
// `create` is safe to run again: it resets the demo accounts and prints a new
// shared password. Set DEMO_PASSWORD to choose your own (12+ characters with
// upper case, lower case and a number).
// `disable` blocks all demo logins and closes the demo census campaign.

import { readFileSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const DEMO_CAMPAIGN = 'Demo census campaign'

const accounts = [
  { key: 'central', label: 'Central admin', email: 'demo.central@irepo-demo.invalid', role: 'central_admin', zone: null },
  { key: 'zone', label: 'Zone A admin', email: 'demo.zoneadmin@irepo-demo.invalid', role: 'zone_admin', zone: 'A' },
  { key: 'census', label: 'Census officer (Zone A)', email: 'demo.census@irepo-demo.invalid', role: 'census_officer', zone: 'A' },
  { key: 'security', label: 'Security officer', username: 'DEMOSECURITY', role: 'security_officer', rank: 'officer' },
  { key: 'chief', label: 'Security chief', username: 'DEMOCHIEF', role: 'security_officer', rank: 'chief' }
]

function readEnvFile() {
  try {
    return Object.fromEntries(
      readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
        .split('\n')
        .map(line => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
        .filter(Boolean)
        .map(([, key, value]) => [key, value.replace(/^['"]|['"]$/g, '')])
    )
  } catch {
    return {}
  }
}

function generatePassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789']
  const all = sets.join('')
  const chars = sets.map(set => set[randomInt(set.length)])
  while (chars.length < 16) chars.push(all[randomInt(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

function fail(message) {
  console.error(`\n✖ ${message}\n`)
  process.exit(1)
}

const mode = process.argv[2]
if (!['create', 'disable'].includes(mode)) {
  fail('Usage: node scripts/demo-accounts.mjs create|disable')
}

const url = process.env.SUPABASE_URL || readEnvFile().VITE_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url) fail('Supabase URL not found in .env.local (VITE_SUPABASE_URL).')
if (!serviceKey) fail('Set SUPABASE_SERVICE_ROLE_KEY (Project Settings -> API Keys -> service_role / secret key).')

const password = process.env.DEMO_PASSWORD || generatePassword()
if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,}$/.test(password)) {
  fail('DEMO_PASSWORD needs 12+ characters with upper case, lower case and a number.')
}

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false }
})

const emailFor = account =>
  account.email || `${account.username.toLowerCase()}@security.irepo.invalid`

async function findUser(email) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    const match = data.users.find(user => user.email?.toLowerCase() === email)
    if (match) return match
    if (data.users.length < 1000) return null
  }
  return null
}

async function zoneIdFor(code) {
  if (!code) return null
  const { data, error } = await admin.from('zones').select('id').eq('code', code).single()
  if (error) throw new Error(`Zone ${code} not found: ${error.message}`)
  return data.id
}

async function createAll() {
  const ids = {}

  for (const account of accounts) {
    const email = emailFor(account)
    let user = await findUser(email)

    if (user) {
      const { error } = await admin.auth.admin.updateUserById(user.id, {
        password,
        email_confirm: true,
        ban_duration: 'none'
      })
      if (error) throw error
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: `Demo ${account.label}` }
      })
      if (error) throw error
      user = data.user
    }

    const isSecurity = account.role === 'security_officer'
    const { error: profileError } = await admin
      .from('profiles')
      .upsert({
        id: user.id,
        full_name: `Demo ${account.label}`,
        role: account.role,
        zone_id: await zoneIdFor(account.zone),
        active: true,
        username: isSecurity ? account.username : null,
        security_rank: isSecurity ? account.rank : null,
        must_change_password: false
      })
    if (profileError) throw new Error(`${account.label} profile: ${profileError.message}`)

    ids[account.key] = user.id
  }

  // A census officer only sees data while assigned to an active campaign.
  const zoneA = await zoneIdFor('A')
  let { data: campaign } = await admin
    .from('census_campaigns').select('id').eq('name', DEMO_CAMPAIGN).maybeSingle()

  if (!campaign) {
    const { data, error } = await admin.from('census_campaigns').insert({
      name: DEMO_CAMPAIGN,
      description: 'Created by scripts/demo-accounts.mjs for testing. Safe to close.',
      status: 'active',
      created_by: ids.central,
      started_at: new Date().toISOString()
    }).select('id').single()
    if (error) throw new Error(`Demo campaign: ${error.message}`)
    campaign = data
  } else {
    const { error } = await admin.from('census_campaigns')
      .update({ status: 'active', closed_at: null, paused_at: null })
      .eq('id', campaign.id)
    if (error) throw new Error(`Demo campaign: ${error.message}`)
  }

  const { error: zoneError } = await admin.from('census_campaign_zones')
    .upsert({ campaign_id: campaign.id, zone_id: zoneA }, { onConflict: 'campaign_id,zone_id', ignoreDuplicates: true })
  if (zoneError) throw new Error(`Demo campaign zone: ${zoneError.message}`)

  const { error: officerError } = await admin.from('census_campaign_officers')
    .upsert({
      campaign_id: campaign.id,
      officer_id: ids.census,
      zone_id: zoneA,
      assigned_by: ids.central,
      revoked_at: null,
      revoked_by: null
    }, { onConflict: 'campaign_id,officer_id' })
  if (officerError) throw new Error(`Demo officer assignment: ${officerError.message}`)

  console.log('\nDemo accounts ready. All use the same password:\n')
  console.log(`  Password: ${password}\n`)
  for (const account of accounts) {
    const login = account.email
      ? `Email login     ${account.email}`
      : `Security login  ${account.username}`
    console.log(`  ${account.label.padEnd(26)} ${login}`)
  }
  console.log('\nDisable them when you are done: node scripts/demo-accounts.mjs disable\n')
}

async function disableAll() {
  for (const account of accounts) {
    const user = await findUser(emailFor(account))
    if (!user) continue
    await admin.auth.admin.updateUserById(user.id, { ban_duration: '876000h' })
    await admin.from('profiles').update({ active: false }).eq('id', user.id)
    console.log(`  Disabled ${account.label}`)
  }

  const { data: campaign } = await admin
    .from('census_campaigns').select('id').eq('name', DEMO_CAMPAIGN).maybeSingle()
  if (campaign) {
    await admin.from('census_campaign_officers')
      .update({ revoked_at: new Date().toISOString() })
      .eq('campaign_id', campaign.id).is('revoked_at', null)
    await admin.from('census_campaigns')
      .update({ status: 'closed', closed_at: new Date().toISOString() })
      .eq('id', campaign.id)
    console.log('  Closed the demo census campaign')
  }
  console.log('\nDone. Run `create` again any time to re-enable them with a new password.\n')
}

try {
  await (mode === 'create' ? createAll() : disableAll())
} catch (error) {
  fail(error.message || String(error))
}
