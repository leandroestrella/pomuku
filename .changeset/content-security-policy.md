---
"@lndrstrll/pomuku-config": minor
"@lndrstrll/create-pomuku": minor
---

the built page carries a content security policy: scripts come only from the app and google's sign-in, and the page talks only to its backend. `pomukuVite` adds it by itself; an app that loads anything else (images from other sites, another api, webassembly) names it in `pomukuVite({ csp: { … } })`, or the browser refuses it. an app with its own vite config adds `contentSecurityPolicy({ … })` from `@lndrstrll/pomuku-config/csp`
