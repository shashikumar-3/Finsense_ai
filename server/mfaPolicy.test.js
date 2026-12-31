const test = require('node:test')
const assert = require('node:assert/strict')
const { enforceVerifiedMfa } = require('./mfaPolicy')
const token = aal => `header.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.signature`
test('verified factors require second-factor assurance on API access', () => {
  const user = { factors: [{ status: 'verified' }] }
  assert.throws(() => enforceVerifiedMfa(user, token('aal1')), { status: 403 })
  assert.throws(() => enforceVerifiedMfa(user, 'invalid'), { status: 403 })
  assert.doesNotThrow(() => enforceVerifiedMfa(user, token('aal2')))
})
test('users without verified factors retain existing authentication behavior', () => {
  assert.doesNotThrow(() => enforceVerifiedMfa({ factors: [{ status: 'unverified' }] }, token('aal1')))
})
