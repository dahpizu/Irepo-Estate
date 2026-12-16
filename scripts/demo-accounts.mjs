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
// `disable` closes the demo census campaign and blocks all demo logins.

import { readFileSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const DEMO_CAMPAIGN = 'Demo census campaign'

const accounts = [
  { key: 'central', label: 'Central admin', email: 'demo.central@irepo-demo.invalid', phone: '07000000001', role: 'central_admin', zone: null },
  { key: 'zone', label: 'Zone A admin', email: 'demo.zoneadmin@irepo-demo.invalid', phone: '07000000002', role: 'zone_admin', zone: 'A' },
  { key: 'census', label: 'Census officer (Zone A)', email: 'demo.census@irepo-demo.invalid', phone: '07000000003', role: 'census_officer', zone: 'A' },
  { key: 'security', label: 'Security officer', username: 'DEMOSECURITY', phone: '07000000004', role: 'security_officer', rank: 'officer' },
  { key: 'chief', label: 'Security chief', username: 'DEMOCHIEF', phone: '07000000005', role: 'security_officer', rank: 'chief' }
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

const envFile = readEnvFile()
const url = process.env.SUPABASE_URL || envFile.VITE_SUPABASE_URL
const publishableKey = envFile.VITE_SUPABASE_PUBLISHABLE_KEY
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !publishableKey) fail('Supabase URL or publishable key not found in .env.local.')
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

// Campaign tables only change through the campaign functions, which
// require a signed-in central admin, so act as the demo central admin.
async function signInAsCentral() {
  const client = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const central = accounts.find(account => account.key === 'central')
  const { error } = await client.auth.signInWithPassword({ email: central.email, password })
  if (error) throw new Error(`Could not sign in as the demo central admin: ${error.message}`)
  return client
}

async function findDemoCampaign(client) {
  const { data, error } = await client
    .from('census_campaigns')
    .select('id, status')
    .eq('name', DEMO_CAMPAIGN)
    .neq('status', 'closed')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`Demo campaign lookup: ${error.message}`)
  return data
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
        phone: '234' + account.phone.slice(1),
        active: true,
        username: isSecurity ? account.username : null,
        security_rank: isSecurity ? account.rank : null,
        must_change_password: false
      })
    if (profileError) throw new Error(`${account.label} profile: ${profileError.message}`)

    ids[account.key] = user.id
  }

  // A census officer only sees data while assigned to an active campaign.
  const central = await signInAsCentral()
  let campaign = await findDemoCampaign(central)

  if (!campaign) {
    const { data: id, error } = await central.rpc('create_census_campaign', {
      p_name: DEMO_CAMPAIGN,
      p_description: 'Created by scripts/demo-accounts.mjs for testing. Safe to close.'
    })
    if (error) throw new Error(`Demo campaign: ${error.message}`)
    campaign = { id, status: 'created' }
  }

  if (campaign.status !== 'active') {
    const { error } = await central.rpc('set_census_campaign_status', {
      p_campaign_id: campaign.id,
      p_new_status: 'active'
    })
    if (error) throw new Error(`Starting demo campaign: ${error.message}`)
  }

  const { error: assignError } = await central.rpc('assign_census_officer', {
    p_campaign_id: campaign.id,
    p_officer_id: ids.census
  })
  if (assignError) throw new Error(`Assigning demo census officer: ${assignError.message}`)
  await central.auth.signOut()

  console.log('\nDemo accounts ready. Sign in with the phone number; all use the same password:\n')
  console.log(`  Password: ${password}\n`)
  for (const account of accounts) {
    console.log(`  ${account.label.padEnd(26)} ${account.phone}`)
  }
  console.log('\nDisable them when you are done: node scripts/demo-accounts.mjs disable\n')
}

async function disableAll() {
  // Close the demo campaign first, while the demo central admin can still sign in.
  try {
    const centralUser = await findUser(emailFor(accounts.find(account => account.key === 'central')))
    if (!centralUser) throw new Error('demo central admin not found')
    const { error: resetError } = await admin.auth.admin.updateUserById(centralUser.id, {
      password,
      ban_duration: 'none'
    })
    if (resetError) throw resetError
    const central = await signInAsCentral()
    const campaign = await findDemoCampaign(central)
    if (campaign) {
      const censusUser = await findUser(emailFor(accounts.find(account => account.key === 'census')))
      if (censusUser) {
        await central.rpc('revoke_census_officer_assignment', {
          p_campaign_id: campaign.id,
          p_officer_id: censusUser.id
        })
      }
      const { error } = await central.rpc('set_census_campaign_status', {
        p_campaign_id: campaign.id,
        p_new_status: 'closed'
      })
      if (error) throw error
      console.log('  Closed the demo census campaign')
    }
    await central.auth.signOut()
  } catch (error) {
    console.log(`  Could not close the demo campaign (${error.message}). Close it from the Census Campaigns page.`)
  }

  for (const account of accounts) {
    const user = await findUser(emailFor(account))
    if (!user) continue
    await admin.auth.admin.updateUserById(user.id, { ban_duration: '876000h' })
    await admin.from('profiles').update({ active: false }).eq('id', user.id)
    console.log(`  Disabled ${account.label}`)
  }

  console.log('\nDone. Run `create` again any time to re-enable them with a new password.\n')
}

try {
  await (mode === 'create' ? createAll() : disableAll())
} catch (error) {
  fail(error.message || String(error))
}
