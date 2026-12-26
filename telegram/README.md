# the telegram bot

one bot for every app: write to it, send it a photo or a voice note, and it does what you ask in the right app. it's yours alone: it runs on your own cloudflare account, for free, and answers only the people you list.

| app | what it does |
| --- | --- |
| 📚 georgie | finds, adds (a photo of the cover will do, and becomes its cover), archives a book; notes that one is on loan, or back |
| 💰 linkulino | adds an expense (a photo of the receipt will do), changes one, removes one, on a trip or not |
| 🧵 flax | drafts an application from a job's link; changes an application's status |
| 🦉 cibetti | reads the shopping list, adds to it, removes from it; saves a recipe from a link or a text |

write as you would to a person, in english, italian or spanish: "lent dune to ada", "pizza 18,50 ieri", "se acabó la leche". several things in one message are fine.

**nothing changes without your tap.** the bot shows each change first, with a button to go ahead and one to drop it. to correct it, tap ✏️ and pick the value to change (an expense's date, how it's split, its trip…), or reply to its message in plain words ("no, 21 euro"). a change nobody taps is forgotten after a week. reading is answered at once.

## setting it up

you need the apps online, each with pomuku 0.2 or later (cibetti with its `/import/draft` route), node 22.18 and the cloudflare account they're on. about half an hour.

**1. make the bot.** in telegram, write `/newbot` to [@BotFather](https://t.me/BotFather) and choose a name. it gives you the bot's token: keep it to yourself, whoever has it is the bot.

**2. get a key for the model.** make one in [google ai studio](https://aistudio.google.com/apikey); no card is needed. on the free tier google may use what's sent to improve its products: see [what goes where](#what-goes-where).

**3. put the worker online.** in this repo:

```sh
npm install
cd telegram
npx wrangler login
npx wrangler d1 create pomuku-telegram
cp wrangler.jsonc wrangler.local.jsonc
```

in `wrangler.local.jsonc`, which git ignores, fill in the database's id, the address of each app's worker (leave empty the ones you don't have) and your time zone. then:

```sh
npm run migrate
npm run deploy
```

it prints the bot's address, `https://pomuku-telegram.<account>.workers.dev`.

**4. make an access token for each app**, for each person. open the app, signed in as an admin, then the browser's console (f12), and run this with the address of that app's worker and the person's name:

```js
const { token } = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.endsWith('.session'))))
const answer = await fetch('https://<the app’s worker>/api/v1/tokens', {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'ada, telegram', scope: 'write' }),
})
console.log((await answer.json()).token)
```

it prints the access token (`pmt_…`) once. the name is what the app's history will say. each person has their own, so that the history says who did what, and one can be let go without the others.

**5. save the secrets.** the first two commands ask for their value:

```sh
npx wrangler secret put TELEGRAM_TOKEN -c wrangler.local.jsonc
npx wrangler secret put GEMINI_API_KEY -c wrangler.local.jsonc
```

then point telegram at the bot, with the address from step 3:

```sh
npm run webhook -- https://pomuku-telegram.<account>.workers.dev
```

**6. say who may use it.**

```sh
npm run people
```

it asks for each person's telegram id, language, access tokens and name, checks the tokens with the apps, and saves the list as the `PEOPLE` secret. a saved list can't be read back, so it's written whole each time: keep the access tokens in a password manager if you'll add people later.

- the telegram id is a number, not the @name. to find it, have the person write to the bot while `npx wrangler tail -c wrangler.local.jsonc` is running: it isn't answered yet, but their id shows there
- the name is theirs as the apps have it: it says who paid and whose book it is

write `/start` to the bot: it says what it can do.

## what goes where

- **telegram** carries the messages, and keeps them as it does any chat's.
- **google** (gemini) gets what you send the bot (the words, the photo, the voice note) with your name, the date and the words an app has to choose from: linkulino's people, categories and trips, georgie's themes, owners and languages. for a job it also reads the posting, which is public. it's never sent your books, your expenses or your applications: the bot looks those up itself. what you type while correcting a change goes with what you first sent.
- **the bot's database** holds what's waiting for a tap, deleted once answered or after a week, and the numbers of the deliveries already seen.
- **the logs** say what failed, never what was written. a stranger's message leaves only their telegram id.

someone who takes over your telegram account can do through the bot what you can, a tap at a time. to stop it at once, revoke the access tokens (`DELETE /api/v1/tokens/<id>` in the app) or take the bot off with `npm run webhook -- --off`.

## when something doesn't work

| what you see | what it usually is |
| --- | --- |
| no answer at all | you aren't in `PEOPLE`, or telegram doesn't know the address: `npm run webhook -- --check` shows where it sends and its last failure. `npx wrangler tail -c wrangler.local.jsonc` shows the rest |
| "the AI model isn't answering" | the free tier's limit for the minute or the day, or a wrong `GEMINI_API_KEY` |
| "said no: this access token is not valid" | the token was revoked, or belongs to another app |
| an app isn't mentioned in `/start` | its address is empty in the settings, or the person has no token for it |
| "no AI model is set up" for a recipe | cibetti needs [a key of its own](https://github.com/leandroestrella/cibetti/blob/master/docs/recipe-import.md) |

## working on it

`src/bot.ts` is what happens to a message and to a tap; `src/actions/` has a file per app. a new action is an entry in its app's list: a description for the model, its parameters, and a `run` that answers, asks, or describes a change; it never writes. a change lists its `fields`, the values the ✏️ menu can change: each names the parameter it comes from, and `run` is simply called again with the new one. a new app is a new file there, its name and address in `src/settings.ts`, and its line in `src/words.ts`.

`npm test` at the repo's root runs its tests, against a pretend telegram, model and apps. to try it for real without touching your data, deploy a second copy from a `wrangler.dev.local.jsonc` (its own `name` and database, and the development copies of the apps) with a second bot: telegram sends a bot's messages to one address only.
