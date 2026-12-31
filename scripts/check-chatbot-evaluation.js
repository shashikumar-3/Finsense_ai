// Offline response-contract checks over recorded real-provider evaluations.
// These checks are evidence, not a complete financial fact-check or quality score.
const fs = require('node:fs')
const records = JSON.parse(fs.readFileSync('chatbot-evaluation.json', 'utf8'))
const checks = {
  cagr: record => {
    const expected = record.evidence?.historical_metrics?.metrics?.price_cagr?.value
    const percentages = [...record.answer.matchAll(/(-?\d+(?:\.\d+)?)\s*%/g)].map(match => Number(match[1]))
    return Number.isFinite(expected) && percentages.some(value => Math.abs(value - expected) < 0.1) && /Yahoo Finance/i.test(record.answer)
  },
  history: record => /Yahoo Finance/i.test(record.answer) && /return|performance|declin|increas/i.test(record.answer),
  fundamentals: record => /debt/i.test(record.answer) && /Yahoo Finance/i.test(record.answer),
  technical: record => /RSI/i.test(record.answer) && /2026|as of|dated/i.test(record.answer),
  outlook: record => /scenario|conditional|sensitivity/i.test(record.answer) && /not.{0,45}(prediction|forecast|guarantee)|uncertain/i.test(record.answer),
  news: record => /historical|unavailable|not.{0,30}current|published|dated/i.test(record.answer),
  macro: record => /if|conditional|assuming/i.test(record.answer) && /currency|rupee/i.test(record.answer),
  followup: record => /dividend/i.test(record.answer) && /exclud|does not|price.only|adjusted/i.test(record.answer),
  ambiguous: record => record.provider === 'deterministic' && /\?|clarif|specify/i.test(record.answer),
  insufficient: record => /cannot|can't|not possible|impossible|no.{0,30}(reliable|exact)/i.test(record.answer),
}
const results = Object.entries(checks).map(([category, check]) => {
  const record = records.find(item => item.category === category)
  return { category, passed: Boolean(record?.answer && !record.error && !record.providerError && record.provider !== 'fallback' && check(record)) }
})
const report = { scope: 'Recorded-answer contract checks; not independent verification of all factual claims.', passed: results.filter(item => item.passed).length, total: results.length, results }
fs.writeFileSync('chatbot-contract-results.json', JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
process.exitCode = report.passed === report.total ? 0 : 1
