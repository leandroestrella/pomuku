🇬🇧 English · 🇮🇹 [Italiano](deploy-your-own.it.md) · 🇪🇸 [Español](deploy-your-own.es.md)

# deploy your own

how to run an app on pomuku on your own accounts, for free: one of the four that exist (georgie, linkulino, flax, cibetti), or a new one made from the template. set aside an hour or two. most of it is clicking through google's and cloudflare's pages once.

what you end up with:

| part | what it is | where it lives |
| --- | --- | --- |
| the backend | a worker with a database | your cloudflare account, free plan |
| the sheet | your data, readable and editable | your google drive |
| the web app | a folder of static files | any static host; this guide uses cloudflare pages, also free |

nothing has to be scheduled: no cron job, no timed trigger. a save goes to the sheet right away, and the sheet is looked at when someone opens the app or asks for a sync. the one exception is linkulino, whose settings already hold a monthly schedule that recreates recurring expenses; cloudflare runs it, and there's nothing to set up.

## before you start

- node 22.18 or later, and git
- a [cloudflare](https://dash.cloudflare.com/sign-up) account, with its email confirmed. no card is needed
- a google account

pick a name for your app: lowercase letters, digits and dashes, such as `my-app`. wherever `my-app` appears below, put yours.

keep these at hand as you collect them. only the last two are secret:

| value | from step |
| --- | --- |
| the web app's address | 2 |
| the sign-in client id | 3 |
| the sheet's id | 4 |
| the database's id | 5 |
| the worker's address | 5 |
| the service account's key file | 3 |
| the sync secret | 5 |

## 1. get the code

**a new app:**

```sh
npm create @lndrstrll/pomuku my-app
cd my-app
```

**an app that exists:** fork its repo on github, then clone your fork. for georgie:

```sh
git clone https://github.com/<you>/georgie my-app
cd my-app
```

in a fork, do these two things before going on:

- leave github actions off (they're off in a new fork). the workflows upload to the original's hosting, and only work with settings of your own.
- open `web/index.html` and delete the `<script>` under the comment "PostHog analytics", or your visitors are counted in the original's statistics. if the page has `og:url` and `og:image` lines, put your own address in them.

then, new or forked:

```sh
(cd server && npm install)
(cd web && npm install && npm run dev)
```

the app opens at `http://localhost:5173` on sample data. install `server` before `web`: the web app uses its code. stop it with ctrl+c when you've had a look.

## 2. reserve the web app's address

google and the backend both need to know where the web app will be, so choose that first. with cloudflare pages:

```sh
cd server
npx wrangler login
npx wrangler pages project create my-app --production-branch main
```

it prints the address, `https://my-app.pages.dev`, or a slightly different one if the name was taken. note it down exactly, with no slash at the end.

with a host of your own, use its address (`https://app.example.com`) and skip the last command. it has to be https: google sign-in requires it.

## 3. google: a sign-in and a robot

both live in one project. make it at [console.cloud.google.com](https://console.cloud.google.com/projectcreate), and check that it's the one selected at the top of every page that follows.

**the sign-in** is what the app's sign-in button uses.

1. open [google auth platform](https://console.cloud.google.com/auth/overview) and press **get started**: any app name, your email, audience **external**.
2. under **audience**, press **publish app**. while it's in testing, only the people you list there can sign in. the app asks google for nothing but name and email, so there's no review to wait for.
3. under **clients**, create a client of type **web application**. in **authorised javascript origins** add the address from step 2 and `http://localhost:5173`. leave the redirect uris empty.
4. copy the **client id** (it ends in `.apps.googleusercontent.com`). it's public. the client secret isn't used.

**the robot** is a service account: it reads and writes the sheet for the backend, with no person signed in.

1. enable two apis: [google sheets](https://console.cloud.google.com/apis/library/sheets.googleapis.com) and [google drive](https://console.cloud.google.com/apis/library/drive.googleapis.com). drive is only asked when the sheet last changed.
2. under [service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), create one. it needs no role in the project.
3. open it, then **keys → add key → create new key → json**. a file downloads. treat it like a password: keep it out of the repo's folder.
4. copy the account's email (it ends in `.iam.gserviceaccount.com`).

if google says that creating keys is blocked by a policy, the project belongs to an organisation that forbids them. use a personal google account, or ask the organisation's admin.

## 4. the sheet

1. make a [blank spreadsheet](https://sheets.new) and name it.
2. **share** it with the service account's email, as an **editor**. leave it private to everyone else.
3. copy its id: the long part of its address between `/d/` and `/edit`.

there's no template to copy: the app makes its own tabs, headers included. the `Users` tab appears after your first sign-in, and every other tab with the first thing saved to it. a few apps also want something typed in by hand; see [each app](#what-each-app-adds).

## 5. the backend

in `server/`, make your settings file. a new app already has it; in a fork:

```sh
cp wrangler.jsonc wrangler.local.jsonc
```

make the database, with the name that `database_name` has in that file (in a fork, the app's own: `georgie`, say):

```sh
npx wrangler d1 create my-app
```

it prints a `database_id`. if it offers to add it to your settings, say no and copy it yourself. fill in `wrangler.local.jsonc`, which git ignores:

| setting | value |
| --- | --- |
| `database_id` | the one just printed |
| `GOOGLE_CLIENT_ID` | the client id from step 3 |
| `ALLOWED_ORIGINS` | the web app's address from step 2, then `,http://localhost:5173` |
| `ADMIN_EMAILS` | your google account's email. it's how the first person gets in |
| `SHEET_ID` | the id from step 4 |

any other setting is the app's own, and can stay as it is. in a fork, `name` and `database_name` already hold the app's name: keep them.

then create the tables and put the worker online:

```sh
npm run migrate
npm run deploy
```

the first deploy on a new account asks you to choose a `workers.dev` name. it then prints the worker's address, `https://my-app.<your-name>.workers.dev`.

now the two secrets. a new app has its sync secret in `server/.prod.vars`, after `SYNC_SECRET=`; for a fork, make one with `openssl rand -hex 32`. the first command reads the key file, the second asks you to paste the secret:

```sh
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT -c wrangler.local.jsonc < ~/Downloads/<the key file>.json
npx wrangler secret put SYNC_SECRET -c wrangler.local.jsonc
```

**check:** `https://<the worker's address>/api/v1/health` opens in the browser and says `"ok":true`.

once the app works, move the key file somewhere safe or delete it. you can always make another.

## 6. the web app

in `web/`, copy `.env.example` to `.env.production.local`, which git ignores, and fill it in. both values are public:

```sh
VITE_API_URL=https://<the worker's address>
VITE_GOOGLE_CLIENT_ID=<the client id>
```

the address has no `/api/v1` and no slash at the end. then build, and upload the `dist` folder:

```sh
npm run build
npx wrangler pages deploy dist --project-name my-app --branch main
```

on a host of your own, upload what's inside `dist/` to the site's folder instead, hidden files too (the apps bring an `.htaccess` for apache). any path that isn't a file has to answer with `index.html`, or reloading a page gives a 404; cloudflare pages does that by itself.

these values are written into the build. if one changes, build and upload again.

**check:** open the web app's address and sign in with the account in `ADMIN_EMAILS`. a few seconds later the sheet has a `Users` tab with you on it.

## 7. the sheet's sync menu

the app already sends its changes to the sheet, and looks at the sheet when someone opens it. this adds a menu to do it on the spot, after an edit in the sheet.

1. in the sheet, **extensions → apps script**. replace what's there with the whole of the app's sync script: `apps-script/sync.js`, or `sheet-script/Code.js` in flax. save.
2. **project settings → script properties**, add two:

   | property | value |
   | --- | --- |
   | `SYNC_URL` | `https://<the worker's address>/api/v1/sync` |
   | `SYNC_SECRET` | the sync secret from step 5 |

3. reload the sheet. a **Sync** menu appears after a few seconds. choose **Sync → Sync now**.

the first time, google asks for permission and warns that it hasn't verified the app. the app is the script you just pasted: **advanced → go to (unsafe)**, then allow. then choose **Sync now** again.

**check:** a small message in the sheet says what was taken from it. change a cell, sync, and reload the app: the change is there.

**Sync → Sync by itself after edits** is optional: it makes edits reach the app about a minute later, with nobody asking.

## 8. let other people in

add a row per person to the `Users` tab, with the email of their google account, and sync. `admin` under `Role` lets someone manage people and access tokens; empty is a member. whoever can edit the sheet can change this tab, so share the sheet only with people who may decide who gets in.

## what each app adds

everything above is the same for all of them. these are the differences:

| app | before using it | optional |
| --- | --- | --- |
| a new app | nothing | |
| [georgie](https://github.com/leandroestrella/georgie) | the `Zones` tab (your categories) and the `Lists` tab (owners and languages), as in its [sheet setup](https://github.com/leandroestrella/georgie/blob/master/docs/sheet-setup.md) | [covers on your own host](https://github.com/leandroestrella/georgie/blob/master/cpanel/README.md) |
| [linkulino](https://github.com/leandroestrella/linkulino) | on the `Users` tab, `A` and `B` under `Persona` for the two people who share expenses; a few [categories](https://github.com/leandroestrella/linkulino/blob/master/docs/sheet-setup.md#categorie) | |
| [flax](https://github.com/leandroestrella/flax) | [a file host with php](https://github.com/leandroestrella/flax/blob/master/cpanel/README.md) for its letters and your profile | [a key for automatic drafting](https://github.com/leandroestrella/flax/blob/master/docs/ai-generation.md) |
| [cibetti](https://github.com/leandroestrella/cibetti) | a sheet built by its own script instead of a blank one: do [its deployment guide](https://github.com/leandroestrella/cibetti/blob/master/docs/deployment.md#first-time-setup) steps 1 to 3, then [get the sheet ready](https://github.com/leandroestrella/cibetti/blob/master/server/README.md#connecting-the-sheet). its script is then already in place: in step 7 only set the two properties | [photos on your own host](https://github.com/leandroestrella/cibetti/blob/master/cpanel/README.md), [importing recipes](https://github.com/leandroestrella/cibetti/blob/master/docs/recipe-import.md) |

## when something doesn't work

| what you see | what it usually is |
| --- | --- |
| the app shows sample data | the build had no `VITE_API_URL`. fill in `web/.env.production.local`, build and upload again |
| google says `origin_mismatch`, or the button doesn't appear | the web app's address isn't among the client's javascript origins, letter for letter. a change there takes a few minutes |
| google says access is blocked | the sign-in is still in testing (step 3) |
| "not on the allowlist" | the email isn't in `ADMIN_EMAILS` or on the `Users` tab. after changing the settings, `npm run deploy` again |
| the browser's console mentions cors | `ALLOWED_ORIGINS` doesn't have the web app's address exactly: `https://`, no slash at the end |
| every request fails with an error 500 | the tables aren't there: `npm run migrate` |
| nothing reaches the sheet | the sheet isn't shared with the service account as an editor, one of the two apis isn't enabled, or `SHEET_ID` is wrong. `npx wrangler tail -c wrangler.local.jsonc` shows google's answer as you save something |
| "the sync did not finish" in the sheet | `SYNC_URL` doesn't end in `/api/v1/sync`, or the two sync secrets differ |
| something doesn't load, and the browser's console mentions a content security policy | the built page only loads from itself, google's sign-in and the backend it was built for. if the backend's address changed, build and upload again; anything else is let in under `csp` in `web/vite.config.ts` |
| a `Validation` tab appears (`Sync problems` in cibetti) | it lists the cells the app couldn't take, and why. fix them and sync |

## afterwards

- **what it costs:** nothing, for a household. cloudflare's free plan allows 100,000 requests and 100,000 rows written a day, and a save writes about 10. past that, requests fail until midnight utc; nothing is charged.
- **updating:** in a fork, merge the original's changes, then in `server/` run `npm install`, `npm run migrate` and `npm run deploy`, and in `web/` run `npm install`, build and upload. backend first. a new app moves to a new version of pomuku as its own readme says.
- **a second copy to try things on:** repeat the steps with another sheet, another database and another settings file (`wrangler.dev.local.jsonc`, with its own `name`). a new app comes with that file and the commands for it (`npm run deploy:dev`).
- **writing to it from telegram:** [the bot](../telegram/README.md) works with georgie, linkulino, flax and cibetti, whichever of them you have.
- **leaving:** the sheet is a complete copy of your data, and stays yours. `npx wrangler delete -c wrangler.local.jsonc` takes the worker offline, `npx wrangler d1 delete my-app` deletes the database for good.

**why there's no "deploy to cloudflare" button:** the button copies one folder of a repo and deploys it. an app is a backend and a web app that share code, and it doesn't work until the google side exists, so the button would save two commands and leave a copy without its web app.
