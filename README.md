<img src="assets/pomuku.gif" alt="pomuku mascot" width=15%>

🇬🇧 English · 🇮🇹 [Italiano](README.it.md) · 🇪🇸 [Español](README.es.md)

# pomuku

the common source a family of small web apps grows from: one shared interface kit, sign-in, data layer and backend, so that each app only has to be itself.

**pomuku** is an imagined organism: a fruit full of seeds. one fruit, many possible plants. *pom-* comes from the latin *pomum* and the italian *pomo* (fruit), and from the pomegranate, a single fruit holding hundreds of seeds. *-uku* means nothing at all; it's there to make the word sound small, soft and a little strange, more like a creature than a company. somewhere between a plant, a lab organism and a machine for growing apps.

> status: in use. the packages are on npm as `@lndrstrll/pomuku-*`, and all four apps, georgie, linkulino, flax and cibetti, run on them. [architecture](docs/architecture.md) records what's built and why.

## the idea

pomuku doesn't contain the apps. it grows them.

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart TD
    P((pomuku))
    P --> G[📚 georgie<br/>the home library]
    P --> L[💰 linkulino<br/>shared expenses<br/>and trips]
    P --> F[🧵 flax<br/>job applications]
    P --> C[🦉 cibetti<br/>the kitchen: pantry,<br/>recipes, shopping]
    P -.-> N[the next one]
```

every seed carries the same genes (sign-in, the data layer, the sheet sync, the api) and grows into its own shape: its own data, pages, colours, mascot and name. the seeds don't have to be alike. they can specialise, mutate, cross-breed, or stay small experiments. one can fall and rest, archived, while the others keep growing.

## how the metaphor maps

| in the fruit | in the code |
| --- | --- |
| the fruit | pomuku: this repo and the packages it publishes |
| the genes | what every app inherits: interface kit, sign-in, data layer, backend core, sheet sync, api and mcp |
| a seed | an app's own repo: its data model, pages, theme and words |
| the pulp | a small, fast database each app reads and writes |
| the skin | a google sheet you own: open it, edit it in bulk, or walk away with it |
| a new branch | the next app, started from the template |

the skin matters. these apps began with a google sheet as their only database, so the data was always visible and never locked inside an app. pomuku keeps that promise and drops the price: the apps talk to their own database and answer in milliseconds, while the sheet stays a live, editable copy a minute behind at most.

## what every seed inherits

- 🌱 an interface kit (components, theme tokens, loading and retry states) that each app recolours
- 🔑 sign-in: google today, and a new method written once reaches every app
- ⚡ a data layer that opens on what the device already has and refreshes in the background
- 🗄 a small backend with a sqlite database in the middle
- 📄 two-way sync with a google sheet: the app writes to its database and the sheet catches up within a minute; bulk edits made in the sheet flow back in
- 🤖 a rest api and an mcp endpoint per app, so an assistant or any other tool can read and act on it with its own access token
- 💬 [a telegram bot](telegram/README.md) for all the apps at once: a message, a photo or a voice note becomes a book, an expense, a job application or a line on the shopping list
- 🌍 english, italiano and español
- 🏠 self-hostable: every app is a public repo you can clone and run on accounts of your own, for free: [deploy your own](docs/deploy-your-own.md) goes through it step by step

## starting a new app

```sh
npm create @lndrstrll/pomuku my-app
```

makes a new app's repo with everything working from the first commit: its backend with a schema, migrations and tests, a web app on the shared packages, the sheet's sync script, readmes in english, italiano and español, and the settings of a dev and a production instance in files git ignores. [packages/create-app](packages/create-app/README.md) says what's in it, and [deploy your own](docs/deploy-your-own.md) how to put it online.

## in one sentence

> pomuku is a generative organism for software: one common source from which independent, self-hostable apps grow, each keeping its data in a spreadsheet you own.

## license

[MIT](LICENSE)
