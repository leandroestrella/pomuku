# @lndrstrll/pomuku-i18n

the apps' translations, set up once: [i18next](https://www.i18next.com) in english, italiano and español, with the strings every app shares already in.

```ts
import { createI18n } from '@lndrstrll/pomuku-i18n'

export const i18n = createI18n({
  app: 'library',
  resources: { en: { app: { name: 'library' } }, it: { app: { name: 'biblioteca' } }, es: { app: { name: 'biblioteca' } } },
})
```

- **the language** is, in order: `?lng=` in the address (so a link can be shared in a language), the choice saved on the device, the browser's own. `it-IT` counts as `it`.
- **the shared strings** are `common.*` (loading, save, cancel, try again), `auth.*` (sign in, the wall), `data.*` (offline, changes not sent yet, an outdated save) and `nav.*`. the other packages' components use them.
- **an app's strings are laid over the shared ones**, key by key, so an app rewords any of them by giving the same key: `common: { loadFailed: "couldn't reach the kitchen." }`.
- a test checks that the three languages have the same keys and the same placeholders, with none left empty.
