const { createClient } = require('@supabase/supabase-js')
const { loadEnvFile } = require('node:process')
loadEnvFile('.env')
const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY
if (new URL(url).hostname !== 'rqeokdznshryodmjipid.supabase.co') throw new Error('MAIN project required')
const tokens = [process.env.RLS_TEST_TOKEN_A, process.env.RLS_TEST_TOKEN_B]
if (tokens.some(token => !token)) throw new Error('Two authorized session tokens required')
const clients = tokens.map(token => createClient(url, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } }))
async function main() {
  const users = await Promise.all(clients.map((client, i) => client.auth.getUser(tokens[i])))
  if (users.some(result => result.error || !result.data.user) || users[0].data.user.id === users[1].data.user.id) throw new Error('Two distinct authenticated users required')
  let incomplete = false
  for (const table of ['portfolios', 'portfolio_transactions', 'financial_planning_profiles', 'financial_planning_cashflows', 'financial_planning_assets', 'financial_planning_goals']) {
    for (let i = 0; i < 2; i++) {
      const userId = users[i].data.user.id
      const query = clients[i].from(table).select('id')
      const own = table === 'portfolio_transactions'
        ? await clients[i].from(table).select('id,portfolios!inner(user_id)').eq('portfolios.user_id', userId).limit(1)
        : await query.eq('user_id', userId).limit(1)
      if (own.error) throw new Error(`${table}: own read failed`)
      if (!own.data.length) { console.log(`${table}: account ${i+1} BLOCKED (no visible fixture)`); incomplete = true; continue }
      const other = await clients[1-i].from(table).select('id').eq('id', own.data[0].id)
      if (other.error || other.data.length) throw new Error(`${table}: isolation check failed`)
      console.log(`${table}: account ${i+1} PASS`)
    }
  }
  if (incomplete) process.exitCode = 2
}
main().catch(() => { console.error('RLS verification failed; inspect authorized account configuration and policies.'); process.exitCode = 1 })
