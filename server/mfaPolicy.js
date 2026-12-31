// Call only after Supabase getUser(token) has verified the bearer token.
function enforceVerifiedMfa(user, verifiedToken) {
  if (!user?.factors?.some(factor => factor.status === 'verified')) return
  let claims
  try { claims = JSON.parse(Buffer.from(verifiedToken.split('.')[1], 'base64url').toString('utf8')) } catch { claims = {} }
  if (claims.aal !== 'aal2') throw Object.assign(new Error('Verify your authenticator before accessing your workspace.'), { status: 403, code: 'MFA_REQUIRED' })
}
module.exports = { enforceVerifiedMfa }
