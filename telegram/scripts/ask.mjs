// Asks for a line in the terminal. A hidden one shows a dot for each character
// instead of what's typed or pasted.
import readline from 'node:readline'
import { Writable } from 'node:stream'

export function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    // readline redraws the line as it's typed: its own writing goes nowhere, and this stands in for it
    const prompt = readline.createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: true })
    let asking = true
    // the question has a line of its own: only what's typed is drawn again, which a narrow window can't wrap
    process.stdout.write(`${question}\n`)
    const draw = () => asking && process.stdout.write(`\r\x1b[K> ${hidden ? '•'.repeat(Math.min(prompt.line.length, 12)) : prompt.line.slice(-60)}`)
    draw()
    process.stdin.on('keypress', draw)
    prompt.on('SIGINT', () => {
      process.stdout.write('\n')
      process.exit(1)
    })
    prompt.question('', (answer) => {
      asking = false
      process.stdin.off('keypress', draw)
      prompt.close()
      process.stdout.write('\n')
      resolve(answer.trim())
    })
  })
}
