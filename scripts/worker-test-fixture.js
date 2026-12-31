// Node ignores -u only when intercepted by worker test setup; see launcher option.
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line)
  if (request.args[0] === 'hang') return
  if (request.stream) console.log(JSON.stringify({ id: request.id, event: { type: 'delta', text: 'answer' } }))
  console.log(JSON.stringify({ id: request.id, result: { pid: process.pid, value: request.args[0] }, timings: {}, worker_ms: 1 }))
})
