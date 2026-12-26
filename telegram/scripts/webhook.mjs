// Tells telegram where to send the messages written to the bot: its webhook.
// Run once, after the worker is deployed and has its TELEGRAM_TOKEN.
//
//   npm run webhook -- https://my-bot.my-account.workers.dev     sets it
//   npm run webhook -- --check                                   what telegram says about it
//   npm run webhook -- --off                                     stops it
//
// Asks for the bot's token and never prints it (TELEGRAM_TOKEN in the
// environment is used instead when it's there).
import readline from 'node:readline'
import { Writable } from 'node:stream'
import { webhookSecret } from '../src/telegram.ts'

const given = process.argv.slice(2)
const flag = given.find((one) => one.startsWith('--'))
const address = given.find((one) => !one.startsWith('--'))?.replace(/\/+$/, '')
if (flag ? !['--check', '--off'].includes(flag) : !/^https:\/\/[^/]+$/.test(address ?? '')) {
  console.error('usage: npm run webhook -- https://<the worker’s address> | --check | --off')
  process.exit(1)
}

/** Asks for the token, showing a dot for each character rather than what's typed. */
function askToken() {
  return new Promise((resolve) => {
    const question = 'paste the bot’s token, from BotFather, and press enter: '
    // readline redraws the line as it's typed: its own writing goes nowhere, and the dots stand in for it
    const prompt = readline.createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: true })
    let asking = true
    const draw = () => asking && process.stdout.write(`\r\x1b[K${question}${'•'.repeat(Math.min(prompt.line.length, 12))}`)
    draw()
    process.stdin.on('keypress', draw)
    prompt.on('SIGINT', () => {
      process.stdout.write('\n')
      process.exit(1)
    })
    prompt.question('', (answer) => {
      asking = false
      prompt.close()
      process.stdout.write('\nasking telegram…\n')
      resolve(answer.trim())
    })
  })
}

const token = process.env.TELEGRAM_TOKEN?.trim() || (await askToken())

async function telegram(method, params = {}) {
  // a failure's own words could repeat the address, and the address holds the token
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params),
  }).catch(() => null)
  const answer = await response?.json().catch(() => null)
  if (!answer?.ok) {
    console.error(`telegram ${method}: ${answer?.description ?? 'no answer'}`)
    process.exit(1)
  }
  return answer.result
}

const me = await telegram('getMe')
if (flag === '--off') {
  await telegram('deleteWebhook')
  console.log(`stopped: what's written to @${me.username} goes nowhere`)
} else if (!flag) {
  const health = await fetch(`${address}/health`).then((response) => response.json()).catch(() => null)
  if (health?.app !== 'telegram') {
    console.error(`${address} doesn't answer as the bot: is it deployed, and is that its address?`)
    process.exit(1)
  }
  await telegram('setWebhook', {
    url: `${address}/telegram`,
    secret_token: await webhookSecret(token),
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
  })
  console.log(`set: what's written to @${me.username} goes to ${address}`)
} else {
  const hook = await telegram('getWebhookInfo')
  console.log(hook.url ? `@${me.username} sends to ${new URL(hook.url).origin}` : `@${me.username} sends nowhere`)
  if (hook.pending_update_count) console.log(`waiting to be delivered: ${hook.pending_update_count}`)
  if (hook.last_error_message) console.log(`last failure, ${new Date(hook.last_error_date * 1000).toISOString()}: ${hook.last_error_message}`)
}
