/** The strings every app shares. An app's own strings are laid over these, so any of them can be reworded. */
export const en = {
  common: {
    loading: 'one moment',
    empty: 'nothing here yet',
    cancel: 'cancel',
    save: 'save',
    close: 'close',
    search: 'search',
    all: 'all',
    back: 'back',
    of: 'of',
    loadFailed: "couldn't reach the app's data. it may just be a bad connection.",
    retry: 'try again',
  },
  auth: {
    demo: 'sample data',
    notConfigured: 'sign-in not configured yet',
    signIn: 'sign in',
    signOut: 'sign out',
    signingIn: 'loading google…',
    notAuthorized: 'not on the list',
    wallTitle: 'this part is private',
    wallBody: 'sign in, top right, to see it.',
    wallNotAllowed:
      "you're signed in, but this google account isn't on the list. ask whoever runs this app to add you, or sign out and try another account.",
    signInFailed: "sign-in didn't work, try again",
  },
  data: {
    offline: "you're offline",
    pending_one: '{{count}} change not sent yet',
    pending_other: '{{count}} changes not sent yet',
    outdated: 'this changed since you opened it. it now shows the latest: check and try again.',
    notSent: "a change made offline couldn't be saved",
  },
  nav: {
    language: 'change language',
    about: 'about',
    repo: 'source code',
    privacy: 'privacy',
  },
}

export type SharedStrings = typeof en
