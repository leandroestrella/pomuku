<img src="assets/pomuku.gif" alt="mascotte di pomuku" width=15%>

🇬🇧 [English](README.md) · 🇮🇹 Italiano · 🇪🇸 [Español](README.es.md)

# pomuku

la sorgente comune da cui cresce una famiglia di piccole web app: un unico kit d'interfaccia, accesso, livello dati e backend condivisi, così che ogni app debba solo essere sé stessa.

**pomuku** è un organismo immaginario: un frutto pieno di semi. un frutto, tante piante possibili. *pom-* viene dal latino *pomum* e dall'italiano *pomo*, e dalla melagrana, un solo frutto che contiene centinaia di semi. *-uku* non significa niente; serve a far suonare la parola piccola, morbida e un po' strana, più creatura che azienda. qualcosa tra una pianta, un organismo da laboratorio e una macchina per far crescere app.

> stato: in uso. i pacchetti sono su npm come `@lndrstrll/pomuku-*`, e tutte e quattro le app, georgie, linkulino, flax e cibetti, ci girano sopra. [architettura](docs/architecture.md) (in inglese) racconta cosa è stato costruito e perché.

## l'idea

pomuku non contiene le app. le fa crescere.

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart TD
    P((pomuku))
    P --> G[📚 georgie<br/>la biblioteca di casa]
    P --> L[💰 linkulino<br/>spese condivise<br/>e viaggi]
    P --> F[🧵 flax<br/>candidature di lavoro]
    P --> C[🦉 cibetti<br/>la cucina: dispensa,<br/>ricette, spesa]
    P -.-> N[la prossima]
```

ogni seme porta gli stessi geni (accesso, livello dati, sincronizzazione col foglio, api) e cresce nella sua forma: i suoi dati, le sue pagine, i suoi colori, la sua mascotte e il suo nome. i semi non devono somigliarsi. possono specializzarsi, mutare, incrociarsi, o restare piccoli esperimenti. uno può cadere e riposare, archiviato, mentre gli altri continuano a crescere.

## come si traduce la metafora

| nel frutto | nel codice |
| --- | --- |
| il frutto | pomuku: questo repo e i pacchetti che pubblica |
| i geni | ciò che ogni app eredita: kit d'interfaccia, accesso, livello dati, nucleo del backend, sincronizzazione col foglio, api e mcp |
| un seme | il repo di un'app: il suo modello dati, le pagine, il tema e le parole |
| la polpa | un piccolo database veloce che ogni app legge e scrive |
| la buccia | un foglio google tuo: aprilo, modificalo in blocco, o portalo via |
| un nuovo ramo | la prossima app, nata dal modello |

la buccia conta. queste app sono nate con un foglio google come unico database, così i dati erano sempre visibili e mai chiusi dentro un'app. pomuku mantiene la promessa e toglie il prezzo: le app parlano col proprio database e rispondono in millisecondi, mentre il foglio resta una copia viva e modificabile, al massimo un minuto indietro.

## cosa eredita ogni seme

- 🌱 un kit d'interfaccia (componenti, token del tema, stati di caricamento e di riprova) che ogni app ricolora
- 🔑 l'accesso: google oggi, e un metodo nuovo scritto una volta arriva a tutte le app
- ⚡ un livello dati che apre con ciò che il dispositivo ha già e aggiorna in background
- 🗄 un piccolo backend con un database sqlite in mezzo
- 📄 sincronizzazione nei due sensi con un foglio google: l'app scrive nel suo database e il foglio si aggiorna entro un minuto; le modifiche in blocco fatte nel foglio rientrano
- 🤖 un'api rest e un endpoint mcp per app, così un assistente o qualsiasi altro strumento può leggerla e agire con un proprio token di accesso
- 💬 [un bot telegram](telegram/README.md) per tutte le app insieme: un messaggio, una foto o un vocale diventa un libro, una spesa, una candidatura o una riga della lista della spesa
- 🌍 english, italiano ed español
- 🏠 installabile in proprio: ogni app è un repo pubblico da clonare e far girare sui tuoi account, gratis: [installane una tua](docs/deploy-your-own.it.md) lo spiega passo per passo

## iniziare una nuova app

```sh
npm create @lndrstrll/pomuku mia-app
```

crea il repo di una nuova app con tutto funzionante dal primo commit: il backend con uno schema, le migrazioni e i test, una web app sui pacchetti condivisi, lo script di sincronizzazione del foglio, i readme in english, italiano e español, e le impostazioni di un'istanza dev e di una di produzione in file che git ignora. [packages/create-app](packages/create-app/README.md) dice cosa contiene, e [installane una tua](docs/deploy-your-own.it.md) come metterla online.

## in una frase

> pomuku è un organismo generativo per il software: un'unica sorgente comune da cui crescono app indipendenti e installabili in proprio, ognuna con i dati in un foglio di calcolo che è tuo.

## licenza

[MIT](LICENSE)
