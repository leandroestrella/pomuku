import type { SharedStrings } from './en.js'

export const it: SharedStrings = {
  common: {
    loading: 'un attimo',
    empty: 'qui non c’è ancora niente',
    cancel: 'annulla',
    save: 'salva',
    close: 'chiudi',
    search: 'cerca',
    all: 'tutto',
    back: 'indietro',
    of: 'di',
    loadFailed: 'non riesco a raggiungere i dati dell’app. forse è solo la connessione.',
    retry: 'riprova',
  },
  auth: {
    demo: 'dati di esempio',
    notConfigured: 'accesso non ancora configurato',
    signIn: 'accedi',
    signOut: 'esci',
    signingIn: 'carico google…',
    notAuthorized: 'non sei nella lista',
    wallTitle: 'questa parte è privata',
    wallBody: 'accedi in alto a destra per vederla.',
    wallNotAllowed:
      'hai fatto l’accesso, ma questo account google non è nella lista. chiedi a chi gestisce questa app di aggiungerti, oppure esci e prova con un altro account.',
    signInFailed: 'l’accesso non è riuscito, riprova',
  },
  data: {
    offline: 'sei offline',
    pending_one: '{{count}} modifica non ancora inviata',
    pending_other: '{{count}} modifiche non ancora inviate',
    outdated: 'è cambiato da quando l’hai aperto. ora vedi la versione più recente: controlla e riprova.',
    notSent: 'una modifica fatta offline non è stata salvata',
  },
  nav: {
    language: 'cambia lingua',
    about: 'informazioni',
    repo: 'codice sorgente',
    privacy: 'privacy',
  },
}
