/** The page's words. The strings every app shares (the language menu) come from pomuku's own i18n package. */
import type { LanguageCode, Strings } from '@lndrstrll/pomuku-i18n'

export const strings = {
  en: {
    tagline: 'one fruit, many seeds.',
    lead: 'the common source a family of small web apps grows from: one shared interface kit, sign-in, data layer and backend, so that each app only has to be itself.',
    name: 'pomuku is an imagined organism: a fruit full of seeds. one fruit, many possible plants. pom- comes from the latin pomum and the italian pomo (fruit), and from the pomegranate, a single fruit holding hundreds of seeds. -uku means nothing at all; it makes the word sound small, soft and a little strange.',
    idea: {
      title: 'the idea',
      genes: "pomuku doesn't contain the apps. it grows them. every seed carries the same genes (sign-in, the data layer, the sheet sync, the api) and grows into its own shape: its own data, pages, colours and name.",
      skin: 'each app keeps its data in a google sheet you own: open it, edit it in bulk, or walk away with it. the app itself reads and writes a small, fast database, and the sheet stays a live copy.',
    },
    seeds: {
      open: 'open the app',
      code: 'code',
      soon: 'soon on pomuku',
      next: 'the next one',
      selfHost: 'every app is self-hostable.',
      what: { linkulino: 'shared expenses and trips', georgie: 'the home library', flax: 'job applications', cibetti: 'the kitchen: pantry, recipes, shopping' },
    },
    nav: { privacy: 'privacy policy', portfolio: "the author's website", repo: "pomuku's code" },
  },
  it: {
    tagline: 'un frutto, tanti semi.',
    lead: "la sorgente comune da cui cresce una famiglia di piccole web app: un unico kit d'interfaccia, accesso, livello dati e backend condivisi, così che ogni app debba solo essere sé stessa.",
    name: "pomuku è un organismo immaginario: un frutto pieno di semi. un frutto, tante piante possibili. pom- viene dal latino pomum e dall'italiano pomo, e dalla melagrana, un solo frutto che contiene centinaia di semi. -uku non significa niente; fa suonare la parola piccola, morbida e un po' strana.",
    idea: {
      title: "l'idea",
      genes: 'pomuku non contiene le app. le fa crescere. ogni seme porta gli stessi geni (accesso, livello dati, sincronizzazione col foglio, api) e cresce nella sua forma: i suoi dati, le sue pagine, i suoi colori e il suo nome.',
      skin: "ogni app tiene i suoi dati in un foglio google tuo: aprilo, modificalo in blocco, o portatelo via. l'app legge e scrive in un piccolo database veloce, e il foglio resta una copia viva.",
    },
    seeds: {
      open: "apri l'app",
      code: 'codice',
      soon: 'presto su pomuku',
      next: 'la prossima',
      selfHost: 'ogni app si può ospitare da sé.',
      what: { linkulino: 'spese condivise e viaggi', georgie: 'la biblioteca di casa', flax: 'candidature di lavoro', cibetti: 'la cucina: dispensa, ricette, spesa' },
    },
    nav: { privacy: 'informativa sulla privacy', portfolio: "il sito dell'autore", repo: 'il codice di pomuku' },
  },
  es: {
    tagline: 'una fruta, muchas semillas.',
    lead: 'la fuente común de la que crece una familia de pequeñas web apps: un mismo kit de interfaz, inicio de sesión, capa de datos y backend compartidos, para que cada app solo tenga que ser ella misma.',
    name: 'pomuku es un organismo imaginario: una fruta llena de semillas. una fruta, muchas plantas posibles. pom- viene del latín pomum y del italiano pomo (fruta), y de la granada, una sola fruta que guarda cientos de semillas. -uku no significa nada; hace que la palabra suene pequeña, blanda y un poco rara.',
    idea: {
      title: 'la idea',
      genes: 'pomuku no contiene las apps. las hace crecer. cada semilla lleva los mismos genes (inicio de sesión, capa de datos, sincronización con la hoja, api) y crece con su propia forma: sus datos, sus páginas, sus colores y su nombre.',
      skin: 'cada app guarda sus datos en una hoja de google tuya: ábrela, edítala en bloque, o llévatela. la app lee y escribe en una base de datos pequeña y rápida, y la hoja sigue siendo una copia viva.',
    },
    seeds: {
      open: 'abrir la app',
      code: 'código',
      soon: 'pronto en pomuku',
      next: 'la próxima',
      selfHost: 'cada app se puede alojar por cuenta propia.',
      what: { linkulino: 'gastos compartidos y viajes', georgie: 'la biblioteca de casa', flax: 'postulaciones laborales', cibetti: 'la cocina: despensa, recetas, compras' },
    },
    nav: { privacy: 'política de privacidad', portfolio: 'el sitio del autor', repo: 'el código de pomuku' },
  },
} satisfies Record<LanguageCode, Strings>
