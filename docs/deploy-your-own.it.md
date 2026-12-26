🇬🇧 [English](deploy-your-own.md) · 🇮🇹 Italiano · 🇪🇸 [Español](deploy-your-own.es.md)

# installane una tua

come far girare un'app su pomuku sui tuoi account, gratis: una delle quattro che esistono (georgie, linkulino, flax, cibetti), o una nuova creata dal modello. metti in conto un'ora o due. per lo più si tratta di passare, una volta sola, per le pagine di google e di cloudflare.

cosa avrai alla fine:

| parte | cos'è | dove sta |
| --- | --- | --- |
| il backend | un worker con un database | il tuo account cloudflare, piano gratuito |
| il foglio | i tuoi dati, da leggere e modificare | il tuo google drive |
| la web app | una cartella di file statici | qualsiasi host statico; questa guida usa cloudflare pages, anch'esso gratuito |

non c'è niente da programmare: nessun cron, nessun trigger a tempo. un salvataggio va subito al foglio, e il foglio viene guardato quando qualcuno apre l'app o chiede una sincronizzazione. l'unica eccezione è linkulino, che ha già nelle impostazioni una pianificazione mensile per ricreare le spese ricorrenti; la esegue cloudflare, e non c'è niente da configurare.

## prima di iniziare

- node 22.18 o successivo, e git
- un account [cloudflare](https://dash.cloudflare.com/sign-up), con l'email confermata. non serve una carta
- un account google

scegli un nome per la tua app: lettere minuscole, cifre e trattini, come `my-app`. dove qui sotto leggi `my-app`, metti il tuo.

tieni da parte questi valori man mano che li raccogli. solo gli ultimi due sono segreti:

| valore | dal passo |
| --- | --- |
| l'indirizzo della web app | 2 |
| il client id per l'accesso | 3 |
| l'id del foglio | 4 |
| l'id del database | 5 |
| l'indirizzo del worker | 5 |
| il file della chiave dell'account di servizio | 3 |
| il segreto della sincronizzazione | 5 |

## 1. prendi il codice

**un'app nuova:**

```sh
npm create @lndrstrll/pomuku my-app
cd my-app
```

**un'app che esiste:** fai un fork del suo repo su github, poi clona il tuo fork. per georgie:

```sh
git clone https://github.com/<tu>/georgie my-app
cd my-app
```

in un fork, fai queste due cose prima di andare avanti:

- lascia spente le github actions (in un fork nuovo lo sono già). i workflow caricano sull'hosting dell'originale, e funzionano solo con impostazioni tue.
- apri `web/index.html` e cancella lo `<script>` sotto il commento "PostHog analytics", o le tue visite finiscono nelle statistiche dell'originale. se la pagina ha le righe `og:url` e `og:image`, mettici il tuo indirizzo.

poi, per un'app nuova o un fork:

```sh
(cd server && npm install)
(cd web && npm install && npm run dev)
```

l'app si apre su `http://localhost:5173` con dati di esempio. installa `server` prima di `web`: la web app usa il suo codice. quando hai dato un'occhiata, fermala con ctrl+c.

## 2. riserva l'indirizzo della web app

google e il backend devono sapere dove starà la web app, quindi si sceglie per primo. con cloudflare pages:

```sh
cd server
npx wrangler login
npx wrangler pages project create my-app --production-branch main
```

stampa l'indirizzo, `https://my-app.pages.dev`, o uno un po' diverso se il nome era preso. annotalo esattamente, senza barra finale.

con un host tuo, usa il suo indirizzo (`https://app.example.com`) e salta l'ultimo comando. dev'essere https: lo richiede l'accesso con google.

## 3. google: un accesso e un robot

stanno tutti e due in un progetto. crealo su [console.cloud.google.com](https://console.cloud.google.com/projectcreate), e controlla che sia quello selezionato in cima a ogni pagina che segue.

**l'accesso** è ciò che usa il pulsante per entrare nell'app.

1. apri [google auth platform](https://console.cloud.google.com/auth/overview) e premi **inizia**: un nome qualsiasi per l'app, la tua email, pubblico **esterno**.
2. in **pubblico**, premi **pubblica app**. finché è in fase di test può entrare solo chi aggiungi a mano a quell'elenco. l'app chiede a google solo nome ed email, quindi non c'è nessuna verifica da aspettare.
3. in **client**, crea un client di tipo **applicazione web**. in **origini javascript autorizzate** aggiungi l'indirizzo del passo 2 e `http://localhost:5173`. lascia vuoti gli uri di reindirizzamento.
4. copia il **client id** (finisce con `.apps.googleusercontent.com`). è pubblico. il client secret non si usa.

**il robot** è un account di servizio: legge e scrive il foglio per conto del backend, senza che nessuno abbia fatto l'accesso.

1. abilita due api: [google sheets](https://console.cloud.google.com/apis/library/sheets.googleapis.com) e [google drive](https://console.cloud.google.com/apis/library/drive.googleapis.com). a drive si chiede solo quando il foglio è cambiato l'ultima volta.
2. in [account di servizio](https://console.cloud.google.com/iam-admin/serviceaccounts), creane uno. non gli serve nessun ruolo nel progetto.
3. aprilo, poi **chiavi → aggiungi chiave → crea nuova chiave → json**. si scarica un file. trattalo come una password: tienilo fuori dalla cartella del repo.
4. copia l'email dell'account (finisce con `.iam.gserviceaccount.com`).

se google dice che una policy blocca la creazione di chiavi, il progetto appartiene a un'organizzazione che le vieta. usa un account google personale, o chiedi a chi amministra l'organizzazione.

## 4. il foglio

1. crea un [foglio vuoto](https://sheets.new) e dagli un nome.
2. **condividilo** con l'email dell'account di servizio, come **editor**. lascialo privato per tutti gli altri.
3. copia il suo id: la parte lunga dell'indirizzo, tra `/d/` e `/edit`.

non c'è un modello da copiare: l'app crea da sola le sue schede, intestazioni comprese. la scheda `Users` compare dopo il tuo primo accesso, e ogni altra scheda con la prima cosa che ci salvi. alcune app vogliono anche qualcosa scritto a mano; vedi [ogni app](#cosa-aggiunge-ogni-app).

## 5. il backend

in `server/`, crea il tuo file di impostazioni. un'app nuova ce l'ha già; in un fork:

```sh
cp wrangler.jsonc wrangler.local.jsonc
```

crea il database, con il nome che `database_name` ha in quel file (in un fork, quello dell'app: `georgie`, per esempio):

```sh
npx wrangler d1 create my-app
```

stampa un `database_id`. se ti propone di aggiungerlo alle impostazioni, di' di no e copialo tu. compila `wrangler.local.jsonc`, che git ignora:

| impostazione | valore |
| --- | --- |
| `database_id` | quello appena stampato |
| `GOOGLE_CLIENT_ID` | il client id del passo 3 |
| `ALLOWED_ORIGINS` | l'indirizzo della web app del passo 2, poi `,http://localhost:5173` |
| `ADMIN_EMAILS` | l'email del tuo account google. è così che entra la prima persona |
| `SHEET_ID` | l'id del passo 4 |

ogni altra impostazione è propria dell'app, e può restare com'è. in un fork, `name` e `database_name` hanno già il nome dell'app: lasciali.

poi crea le tabelle e metti online il worker:

```sh
npm run migrate
npm run deploy
```

su un account nuovo, il primo deploy ti fa scegliere un nome `workers.dev`. poi stampa l'indirizzo del worker, `https://my-app.<il-tuo-nome>.workers.dev`.

ora i due segreti. un'app nuova ha il segreto della sincronizzazione in `server/.prod.vars`, dopo `SYNC_SECRET=`; per un fork, creane uno con `openssl rand -hex 32`. il primo comando legge il file della chiave, il secondo ti chiede di incollare il segreto:

```sh
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT -c wrangler.local.jsonc < ~/Downloads/<il file della chiave>.json
npx wrangler secret put SYNC_SECRET -c wrangler.local.jsonc
```

**controlla:** `https://<l'indirizzo del worker>/api/v1/health` si apre nel browser e dice `"ok":true`.

quando l'app funziona, sposta il file della chiave in un posto sicuro o cancellalo. puoi sempre crearne un'altra.

## 6. la web app

in `web/`, copia `.env.example` in `.env.production.local`, che git ignora, e compilalo. tutti e due i valori sono pubblici:

```sh
VITE_API_URL=https://<l'indirizzo del worker>
VITE_GOOGLE_CLIENT_ID=<il client id>
```

l'indirizzo va senza `/api/v1` e senza barra finale. poi compila, e carica la cartella `dist`:

```sh
npm run build
npx wrangler pages deploy dist --project-name my-app --branch main
```

su un host tuo, carica invece il contenuto di `dist/` nella cartella del sito, file nascosti compresi (le app portano un `.htaccess` per apache). ogni percorso che non è un file deve rispondere con `index.html`, o ricaricare una pagina dà un 404; cloudflare pages lo fa da solo.

questi valori finiscono scritti nella build. se uno cambia, compila e carica di nuovo.

**controlla:** apri l'indirizzo della web app ed entra con l'account messo in `ADMIN_EMAILS`. dopo qualche secondo il foglio ha una scheda `Users` con te dentro.

## 7. il menu di sincronizzazione del foglio

l'app manda già le sue modifiche al foglio, e guarda il foglio quando qualcuno la apre. questo aggiunge un menu per farlo subito, dopo una modifica nel foglio.

1. nel foglio, **estensioni → apps script**. sostituisci quello che c'è con tutto lo script di sincronizzazione dell'app: `apps-script/sync.js`, o `sheet-script/Code.js` in flax. salva.
2. **impostazioni progetto → proprietà script**, aggiungine due:

   | proprietà | valore |
   | --- | --- |
   | `SYNC_URL` | `https://<l'indirizzo del worker>/api/v1/sync` |
   | `SYNC_SECRET` | il segreto della sincronizzazione del passo 5 |

3. ricarica il foglio. dopo qualche secondo compare un menu **Sync**. scegli **Sync → Sync now**.

la prima volta google chiede il permesso e avvisa di non aver verificato l'app. l'app è lo script che hai appena incollato: **avanzate → vai a (non sicura)**, poi consenti. poi scegli di nuovo **Sync now**.

**controlla:** un piccolo messaggio nel foglio dice cosa ne è stato preso. cambia una cella, sincronizza e ricarica l'app: la modifica c'è.

**Sync → Sync by itself after edits** è facoltativo: fa arrivare le modifiche all'app circa un minuto dopo, senza che nessuno lo chieda.

## 8. fai entrare altre persone

aggiungi una riga a persona nella scheda `Users`, con l'email del suo account google, e sincronizza. `admin` sotto `Role` permette di gestire persone e token di accesso; vuoto è un membro. chi può modificare il foglio può cambiare questa scheda, quindi condividi il foglio solo con chi può decidere chi entra.

## cosa aggiunge ogni app

tutto quanto sopra è uguale per tutte. queste sono le differenze:

| app | prima di usarla | facoltativo |
| --- | --- | --- |
| un'app nuova | niente | |
| [georgie](https://github.com/leandroestrella/georgie) | la scheda `Zones` (le tue categorie) e la scheda `Lists` (proprietari e lingue), come nella sua [guida al foglio](https://github.com/leandroestrella/georgie/blob/master/docs/sheet-setup.md) | [copertine sul tuo host](https://github.com/leandroestrella/georgie/blob/master/cpanel/README.md) |
| [linkulino](https://github.com/leandroestrella/linkulino) | nella scheda `Users`, `A` e `B` sotto `Persona` per le due persone che dividono le spese; qualche [categoria](https://github.com/leandroestrella/linkulino/blob/master/docs/sheet-setup.md#categorie) | |
| [flax](https://github.com/leandroestrella/flax) | [un host di file con php](https://github.com/leandroestrella/flax/blob/master/cpanel/README.md) per le lettere e il tuo profilo | [una chiave per le bozze automatiche](https://github.com/leandroestrella/flax/blob/master/docs/ai-generation.md) |
| [cibetti](https://github.com/leandroestrella/cibetti) | un foglio costruito dal suo script invece di uno vuoto: segui i passi da 1 a 3 della [sua guida](https://github.com/leandroestrella/cibetti/blob/master/docs/deployment.md#first-time-setup), poi [prepara il foglio](https://github.com/leandroestrella/cibetti/blob/master/server/README.md#connecting-the-sheet). lo script è allora già al suo posto: nel passo 7 imposta solo le due proprietà | [foto sul tuo host](https://github.com/leandroestrella/cibetti/blob/master/cpanel/README.md), [importare ricette](https://github.com/leandroestrella/cibetti/blob/master/docs/recipe-import.md) |

le guide delle app sono in inglese.

## quando qualcosa non va

| cosa vedi | cos'è di solito |
| --- | --- |
| l'app mostra dati di esempio | la build non aveva `VITE_API_URL`. compila `web/.env.production.local`, poi rifai la build e caricala |
| google dice `origin_mismatch`, o il pulsante non compare | l'indirizzo della web app non è tra le origini javascript del client, lettera per lettera. una modifica lì ci mette qualche minuto |
| google dice che l'accesso è bloccato | l'accesso è ancora in fase di test (passo 3) |
| "not on the allowlist" | l'email non è in `ADMIN_EMAILS` né nella scheda `Users`. dopo aver cambiato le impostazioni, di nuovo `npm run deploy` |
| la console del browser parla di cors | in `ALLOWED_ORIGINS` manca l'indirizzo esatto della web app: `https://`, senza barra finale |
| ogni richiesta fallisce con un errore 500 | le tabelle non ci sono: `npm run migrate` |
| al foglio non arriva niente | il foglio non è condiviso con l'account di servizio come editor, una delle due api non è abilitata, o `SHEET_ID` è sbagliato. `npx wrangler tail -c wrangler.local.jsonc` mostra la risposta di google mentre salvi qualcosa |
| "the sync did not finish" nel foglio | `SYNC_URL` non finisce con `/api/v1/sync`, o i due segreti sono diversi |
| qualcosa non si carica, e la console del browser parla di content security policy | la pagina compilata carica solo da sé stessa, dall'accesso di google e dal backend per cui è stata compilata. se l'indirizzo del backend è cambiato, compila e carica di nuovo; ogni altra cosa si ammette sotto `csp` in `web/vite.config.ts` |
| compare una scheda `Validation` (`Sync problems` in cibetti) | elenca le celle che l'app non ha potuto prendere, e perché. correggile e sincronizza |

## dopo

- **quanto costa:** niente, per una casa. il piano gratuito di cloudflare permette 100.000 richieste e 100.000 righe scritte al giorno, e un salvataggio ne scrive circa 10. oltre, le richieste falliscono fino a mezzanotte utc; non viene addebitato niente.
- **aggiornare:** in un fork, unisci le modifiche dell'originale, poi in `server/` esegui `npm install`, `npm run migrate` e `npm run deploy`, e in `web/` `npm install`, build e caricamento. prima il backend. un'app nuova passa a una nuova versione di pomuku come dice il suo readme.
- **una seconda copia per fare prove:** ripeti i passi con un altro foglio, un altro database e un altro file di impostazioni (`wrangler.dev.local.jsonc`, con un `name` suo). un'app nuova ha già quel file e i suoi comandi (`npm run deploy:dev`).
- **scriverle da telegram:** [il bot](../telegram/README.md) funziona con georgie, linkulino, flax e cibetti, quelle che hai.
- **andarsene:** il foglio è una copia completa dei tuoi dati, e resta tuo. `npx wrangler delete -c wrangler.local.jsonc` toglie il worker dalla rete, `npx wrangler d1 delete my-app` cancella il database per sempre.

**perché non c'è un pulsante "deploy to cloudflare":** il pulsante copia una cartella di un repo e la mette online. un'app è un backend e una web app che condividono codice, e non funziona finché non c'è la parte di google: il pulsante farebbe risparmiare due comandi e lascerebbe una copia senza la sua web app.
