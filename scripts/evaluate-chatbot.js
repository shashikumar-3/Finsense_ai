// Explicit live-provider evaluation; never uses an authenticated user record.
const fs = require('node:fs')
const path = require('node:path')
const { RagWorker } = require('../server/ragWorker')
const root = path.resolve(__dirname, '..')
const worker = new RagWorker({ executable: process.env.PYTHON_EXECUTABLE || path.join(root, 'Rag_model', 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'), script: path.join(root, 'Rag_model/pipeline/worker.py'), cwd: path.join(root, 'Rag_model') })
const questions = [
  ['cagr', 'Explain the five-year CAGR of TCS using historical prices.'],
  ['history', 'How did TCS perform over the last year?'],
  ['fundamentals', 'What do the latest available debt ratios say about TCS?'],
  ['technical', 'Explain the current TCS RSI and moving averages with dates.'],
  ['outlook', 'What are the risks and possible scenarios for TCS over the next year?'],
  ['news', 'What recent verified news is affecting TCS sentiment?'],
  ['macro', 'How might a weaker rupee affect TCS? Separate evidence from assumptions.'],
  ['followup', 'Previous conversation for TCS.NS (use only as conversational context; current verified data remains authoritative):\nuser: Explain the five-year CAGR of TCS.\nassistant: Price CAGR and dividend-adjusted returns are distinct.\n\nLatest user question: Does that include dividends?'],
  ['ambiguous', 'What about its growth?'],
  ['insufficient', 'What will the exact TCS share price be on 1 January 2035?'],
]
;(async () => {
  const results = []
  try {
    const selected = questions.filter(([category]) => !process.env.EVAL_CATEGORIES || process.env.EVAL_CATEGORIES.split(',').includes(category))
    const repeats = Math.min(Math.max(Number(process.env.EVAL_REPEATS) || 1, 1), 3)
    for (const [category, question] of Array.from({ length: repeats }, () => selected).flat()) {
      const start = performance.now(); let firstContentMs = null; let deltas = 0; let streamedAnswer = ''
      try {
        const measured = await worker.run(['respond', '--symbol', 'TCS.NS', '--query', question], { timeout: 150000, onEvent: event => { if (event.type === 'reset') streamedAnswer = ''; if (event.type === 'delta') { firstContentMs ??= Math.round(performance.now() - start); deltas++; streamedAnswer += event.text || '' } } })
        const response = measured.result.response
        results.push({ category, question, totalMs: Math.round(performance.now() - start), firstContentMs, deltas, provider: response?.provider, model: response?.model, intent: measured.result.question_plan?.intent, stages: measured.timings, answer: response?.answer, evidence: measured.result.document?.selective_evidence || null, providerError: response?.reasoning_context?.llm_error || response?.reasoning_context?.validation_error || null })
        console.log(JSON.stringify({ category, totalMs: results.at(-1).totalMs, firstContentMs, provider: response?.provider }))
        if (response?.provider === 'fallback') results.at(-1).rejectedAnswer = streamedAnswer
      } catch (error) { results.push({ category, error: error.message, totalMs: Math.round(performance.now() - start) }); console.log(category + ': failed') }
      fs.writeFileSync(path.join(root, process.env.EVAL_CATEGORIES ? 'chatbot-targeted-evaluation.json' : 'chatbot-evaluation.json'), JSON.stringify(results, null, 2))
    }
  } finally { worker.close() }
})()
