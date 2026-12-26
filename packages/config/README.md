# @lndrstrll/pomuku-config

the settings an app's web build shares with the others, so that they stop drifting apart.

```jsonc
// tsconfig.app.json
{ "extends": "@lndrstrll/pomuku-config/tsconfig/app.json", "compilerOptions": { "paths": { "@/*": ["./src/*"] } }, "include": ["src"] }
// tsconfig.node.json
{ "extends": "@lndrstrll/pomuku-config/tsconfig/node.json", "include": ["vite.config.ts"] }
// .oxlintrc.json
{ "extends": ["./node_modules/@lndrstrll/pomuku-config/oxlint.json"] }
```

```ts
// vite.config.ts
import { pomukuVite } from '@lndrstrll/pomuku-config/vite'
export default defineConfig(pomukuVite({ root: import.meta.dirname }))

// vitest.config.ts
import { pomukuVitest } from '@lndrstrll/pomuku-config/vitest'
export default defineConfig(pomukuVitest({ root: import.meta.dirname }))
```

- **vite**: react, tailwind, and `@` for the app's own `src`. `readParent: true` lets the dev server read the folder above, for an about page that shows the repo's readme.
- **the page's content security policy**: `vite build` writes one into the page. scripts come only from the app itself and google's sign-in, and the page talks only to the backend it was built for (`VITE_API_URL`), so a script slipped into it can't run, nor send a sign-in elsewhere. inline scripts already in `index.html` are allowed by their hash. an app that loads anything else says so, or the browser refuses it and says why in its console:

  ```ts
  pomukuVite({ root: import.meta.dirname, csp: { img: ['https:'], connect: ['https://openlibrary.org'] } })
  ```

  the options are `script`, `style`, `img`, `font`, `connect` and `frame` (lists of addresses), `wasm: true` for webassembly, `signIn: false` for a page with no google sign-in; `csp: false` leaves the policy out. a config that doesn't use `pomukuVite` adds the plugin by itself: `contentSecurityPolicy({ … })` from `@lndrstrll/pomuku-config/csp`. who may frame the page can't be said there: the host sends `Content-Security-Policy: frame-ancestors 'self'`. the dev server's page has no policy, so try a change with `npm run build` and `npm run preview`.
- **vitest**: the backend's address and the sign-in client id are forced empty, so that tests never read a developer's `.env.local` and reach a real backend.
- **typescript**: strict, bundler resolution, no emit. `paths` and `include` stay in the app's own file, since they're relative to it.
