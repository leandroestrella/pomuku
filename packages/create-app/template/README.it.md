🇬🇧 [English](README.md) · 🇮🇹 Italiano · 🇪🇸 [Español](README.es.md)

# {{app}}

Una piccola web app costruita su [pomuku](https://github.com/leandroestrella/pomuku):
accesso con Google, un database veloce tutto suo e un Google Sheet di tua
proprietà, sincronizzato con esso in entrambe le direzioni.

```
server/        il backend: un Cloudflare Worker con un database D1
  src/schema.ts    il modello dei dati; ogni tabella rispecchia una scheda del foglio
  src/worker.ts    l'app: le rotte di pomuku più quelle proprie dell'app
  src/testing.ts   il backend come lo eseguono i test
  migrations/      le tabelle del database, generate dallo schema
web/           la web app: Vite e React, sui pacchetti ui, auth, data e i18n di pomuku
apps-script/   lo script del foglio: il suo menu Sync, caricato con clasp
```

## Provala

Serve Node 22.18 o successivo.

```bash
cd server && npm install && npm test
cd ../web && npm install && npm run dev
```

Senza l'indirizzo di un backend la web app gira su dati di esempio, tenuti nella
pagina: niente Cloudflare, niente Google, niente salvato. Installa `server/`
prima di `web/`: la web app prende i tipi delle righe e la validazione dei
moduli da `server/src/schema.ts`.

## Due istanze: dev e produzione

Come ogni app su pomuku, questa gira due volte: un'istanza **dev** su una copia
del foglio, che lo sviluppo e i test possono rompere, e quella di **produzione**
sul foglio vero. Ognuna ha il suo worker, il suo database, il suo foglio e il suo
segreto. Le impostazioni vere stanno in file che git ignora, creati insieme
all'app:

| | dev | produzione |
| --- | --- | --- |
| worker e database | `{{app}}-dev` | `{{app}}` |
| impostazioni del worker | `server/wrangler.dev.local.jsonc` | `server/wrangler.local.jsonc` |
| segreto della sincronizzazione | `server/.dev.vars` | `server/.prod.vars` |
| impostazioni della web app | `web/.env.development.local` | `web/.env.production.local` |
| progetto dello script del foglio | `apps-script/.clasp.json` | `apps-script/.clasp.prod.json` |

`server/wrangler.jsonc` resta nel repository con ogni valore vuoto: è da lì che
copia chi clona, ed è quello che leggono i test e `npm run build`.

I passi qui sotto sono per chi l'ha già fatto. La guida di pomuku,
[installane una tua](https://github.com/leandroestrella/pomuku/blob/master/docs/deploy-your-own.it.md),
passa per ogni pagina e ogni clic, per una sola istanza, e dice cosa controllare
dopo ogni passo.

### 1. Cloudflare

Serve un account Cloudflare; basta il piano gratuito.

```bash
cd server
npx wrangler login
npx wrangler d1 create {{app}}-dev     # stampa un database_id per wrangler.dev.local.jsonc
npx wrangler d1 create {{app}}         # e uno per wrangler.local.jsonc
```

### 2. L'accesso con Google

In [Google Cloud](https://console.cloud.google.com/apis/credentials), un
**ID client OAuth** di tipo *applicazione web*, con le origini della web app
tra le origini JavaScript autorizzate (`http://localhost:5173` per dev,
l'indirizzo del sito per la produzione). L'ID client è pubblico: va sia nelle
impostazioni del worker sia in quelle della web app.

### 3. Le impostazioni

In ogni `wrangler.*local.jsonc`:

| Impostazione | Valore |
| --- | --- |
| `database_id` | da `d1 create` |
| `GOOGLE_CLIENT_ID` | l'ID client OAuth |
| `ALLOWED_ORIGINS` | le origini della web app, separate da virgole: `http://localhost:5173` per dev, quella del sito per la produzione |
| `ADMIN_EMAILS` | la tua email: admin anche con la scheda `Users` vuota |
| `SHEET_ID` | l'ID del foglio dell'istanza, dal suo indirizzo |

Copia `web/.env.example` in `web/.env.development.local` e in
`web/.env.production.local`, con l'indirizzo del worker di ciascuna istanza e
l'ID client. `npm run dev` legge il primo, `npm run build` il secondo.

### 4. Il deploy

```bash
npm run migrate:dev && npm run deploy:dev    # l'istanza dev
npm run migrate && npm run deploy            # quella di produzione
```

Ogni deploy stampa l'indirizzo del worker. Poi costruisci la web app con
`cd ../web && npm run build` e metti `web/dist/` su un qualsiasi hosting statico.

### 5. Il foglio

Crea due fogli, una copia dev e quello vero, ognuno con una scheda `Items`
(intestazioni `ID`, `Name`, `Note`, `Done`, `Archived`) e una scheda `Users`
(`Email`, `Name`, `Language`, `Role`); in un foglio vuoto le crea l'app da sola,
`Users` con il tuo primo accesso e `Items` con il primo elemento salvato. Le
colonne si trovano per intestazione, quindi possono stare in qualsiasi ordine, e
altre colonne possono stare accanto.
Poi, per ciascuno:

1. **Un service account.** In Google Cloud, un progetto con la **Google Sheets
   API** e la **Google Drive API** attive, e un service account con una chiave
   JSON. Un solo account può servire entrambi i fogli.
2. **Condividi il foglio** con l'email del service account, come **editor**.
3. **I segreti del worker:**

   ```bash
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT -c wrangler.dev.local.jsonc   # incolla tutto il JSON della chiave
   npx wrangler secret put SYNC_SECRET -c wrangler.dev.local.jsonc              # quello in .dev.vars
   ```

   e lo stesso con `-c wrangler.local.jsonc` e `.prod.vars` per la produzione.
4. **Lo script del foglio.** Copia `apps-script/.clasp.example.json` in
   `apps-script/.clasp.json` con l'ID del progetto Apps Script del foglio dev
   (Estensioni → Apps Script → Impostazioni progetto), e in `.clasp.prod.json`
   con quello del foglio vero. `cd apps-script && npm install && npm run login`,
   poi `npm run push` (dev) e `npm run push:prod`. In ogni progetto imposta due
   proprietà dello script (Impostazioni progetto → Proprietà script):
   `SYNC_URL` (`https://<l'indirizzo del worker>/api/v1/sync`) e `SYNC_SECRET`.
   Ricarica il foglio: compare un menu **Sync**.
5. **Sync → Sync now.** Con righe già nel foglio questa è la prima
   importazione; una riga senza `ID` ne riceve uno, riscritto nel foglio.

Da lì in poi un salvataggio nell'app arriva al foglio pochi secondi dopo, e una
modifica nel foglio arriva all'app al successivo "Sync now" o quando qualcuno la
riapre. Un valore che l'app non può accettare è elencato in una scheda
`Validation` finché non viene corretto. Il
[readme del server](https://github.com/leandroestrella/pomuku/tree/master/packages/server#the-sheet)
di pomuku descrive le regole della sincronizzazione.

## Farla tua

- **I dati:** cambia `server/src/schema.ts`, poi `npm run migrations` in
  `server/` scrive la migrazione successiva; `npm run migrate:dev` e
  `npm run migrate` la applicano. Le migrazioni aggiungono soltanto: una colonna
  che lo schema non ha più resta nel database.
- **Gli endpoint propri dell'app:** in `server/src/worker.ts`, accanto a
  `/summary`.
- **Le pagine:** `web/src/App.tsx`; le parole, in English, Italiano ed
  Español, in `web/src/strings.ts`; i colori in `web/src/index.css`; la
  mascotte in `web/public/mascot.svg`.
- **Ciò che la pagina carica da altrove:** la pagina compilata porta una content
  security policy, quindi il browser rifiuta ogni script, immagine o richiesta che
  non sia dell'app, del suo backend o dell'accesso con Google. Qualcosa di nuovo si
  ammette in `web/vite.config.ts`: `pomukuVite({ root: import.meta.dirname, csp:
  { img: ['https:'], connect: ['https://api.example.com'] } })`. `npm run dev` non
  ha nessuna policy: controlla con `npm run build` e `npm run preview`.

## Comandi

```bash
# in server/
npm run dev            # il worker su localhost:8787, su un database locale (prima `npm run migrate:local`)
npm test               # tutto il backend su un D1 locale, contro un foglio tenuto in memoria
npm run typecheck
npm run build          # impacchetta il worker senza farne il deploy
npm run migrations     # dopo aver cambiato src/schema.ts: scrive il file della migrazione successiva
npm run migrate:dev    # applica le migrazioni al database dev; `migrate` per la produzione
npm run deploy:dev     # fa il deploy del worker dev; `deploy` per la produzione

# in web/
npm run dev            # sul backend di .env.development.local, o su dati di esempio
npm test
npm run build          # con il backend di .env.production.local, in dist/
```

## Stare al passo con pomuku

L'app dipende dai pacchetti di pomuku su npm. Per passare a una nuova versione,
leggi il loro changelog, poi `npm install @lndrstrll/pomuku-server@<versione>` in
`server/` e lo stesso per i pacchetti `@lndrstrll/pomuku-*` in `web/`, ed esegui
i test. Una modifica allo script del foglio si copia da
`server/node_modules/@lndrstrll/pomuku-server/sheet-script/Code.js` in
`apps-script/sync.js` (sotto il primo commento) e si carica di nuovo.

## Usare l'app da un assistente

Il worker ha un endpoint MCP, perché un assistente legga e modifichi i dati
dell'app con dei tool, in `https://<l'indirizzo del worker>/api/v1/mcp`. Un
admin gli crea un token di accesso (`POST /api/v1/tokens`, con un nome e uno
scope `read` o `write`), e l'assistente lo manda con ogni richiesta. Per Claude
Code:

```sh
claude mcp add --transport http {{app}} https://<l'indirizzo del worker>/api/v1/mcp --header "Authorization: Bearer pmt_…"
```

Ogni modifica che fa resta nella cronologia col nome del token, eliminare una
riga chiede conferma, e ogni token ha un limite di 60 richieste al minuto e
5.000 righe scritte al giorno. `https://<l'indirizzo del worker>/api/v1/openapi.json`
descrive tutta l'api per qualsiasi altro strumento. Il README del pacchetto
server ha i dettagli.
