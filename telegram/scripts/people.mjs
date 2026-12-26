// Saves who may use the bot: asks for each person's telegram id, name, language
// and access tokens, checks the tokens with the apps, and saves the list as the
// worker's PEOPLE secret. Nothing is shown or written down on the way.
//
//   npm run people                                 for wrangler.local.jsonc
//   npm run people -- wrangler.dev.local.jsonc     for another settings file
//
// A saved list can't be read back, so it's written whole each time: have
// everyone's access tokens at hand.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { APPS, LANGUAGES, peopleOf } from '../src/settings.ts'
import { ask } from './ask.mjs'

const config = process.argv[2] ?? 'wrangler.local.jsonc'
const settings = readFileSync(config, 'utf8')
/** Something each app only shows to a person on its list, or to a token of theirs. */
const PRIVATE = { georgie: '/books', linkulino: '/participants', flax: '/applications', cibetti: '/grocery' }
const urls = APPS.map((app) => [app, new RegExp(`^\\s*"${app.toUpperCase()}_URL":\\s*"([^"]+?)/*"`, 'm').exec(settings)?.[1]]).filter(([, url]) => url)
if (!urls.length) {
  console.error(`${config} has no app's address in it`)
  process.exit(1)
}

async function until(question, options, fits) {
  for (;;) {
    const answer = await ask(question, options)
    const problem = await fits(answer)
    if (!problem) return answer
    console.log(`  ${problem}`)
  }
}

async function tokenProblem(app, url, token) {
  if (!token) return null
  if (!token.startsWith('pmt_')) return 'an access token starts with pmt_'
  const response = await fetch(`${url}/api/v1${PRIVATE[app]}`, { headers: { authorization: `bearer ${token}` } }).catch(() => null)
  if (!response) return `${app} doesn't answer at ${url}`
  return response.ok ? null : `${app} doesn't take it: ${(await response.json().catch(() => null))?.error ?? `HTTP ${response.status}`}`
}

/** The names the apps have, where a wrong one would matter: who pays, and whose book it is. */
async function namesIn(tokens) {
  const read = async (app, path, names) => {
    const url = tokens[app] && urls.find(([one]) => one === app)?.[1]
    const answer = url && (await fetch(`${url}/api/v1${path}`, { headers: { authorization: `bearer ${tokens[app]}` } }).then((response) => response.json()).catch(() => null))
    return answer?.ok ? names(answer) : null
  }
  const paying = await read('linkulino', '/participants', ({ participants }) => participants.map((one) => one.name))
  return paying ?? (await read('georgie', '/taxonomies', ({ taxonomies }) => taxonomies.users)) ?? []
}

const people = []
do {
  const telegram = Number(await until('telegram id (a number):', {}, (answer) => (/^\d+$/.test(answer) ? null : 'it’s only digits')))
  const language = await until(`language the bot answers in (${LANGUAGES.join(', ')}; empty for telegram’s):`, {}, (answer) =>
    (!answer || LANGUAGES.includes(answer) ? null : `one of ${LANGUAGES.join(', ')}`))
  const tokens = {}
  for (const [app, url] of urls) {
    const token = await until(`access token for ${app} (empty if they don’t use it):`, { hidden: true }, (answer) => tokenProblem(app, url, answer))
    if (token) tokens[app] = token
    console.log(token ? `  ✅ ${app} takes it` : `  no ${app}`)
  }
  const known = await namesIn(tokens)
  const name = await until(`name, as the apps have it${known.length ? ` (${known.join(', ')})` : ''}:`, {}, (answer) =>
    (!answer ? 'it can’t be empty' : known.length && !known.includes(answer) ? `the apps don't know that name: one of ${known.join(', ')}` : null))
  people.push({ telegram, name, ...(language ? { language } : {}), tokens })
} while (/^y/i.test(await ask('someone else too? (y/n)')))

const list = JSON.stringify(people)
peopleOf(list) // the worker's own check
const saved = spawnSync('npx', ['wrangler', 'secret', 'put', 'PEOPLE', '-c', config], { input: list, stdio: ['pipe', 'ignore', 'inherit'] })
if (saved.status !== 0) process.exit(1)
console.log(`saved: ${people.map(({ name, tokens }) => `${name} (${Object.keys(tokens).join(', ') || 'no apps'})`).join(', ')}`)
