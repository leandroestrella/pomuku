# @lndrstrll/pomuku-auth

sign-in for the web apps. google vouches for a person once; the app trades google's id token with its backend for a session, which is what every later request carries (the backend is on another origin, so nothing uses cookies). the session is remembered on the device: the next visit opens signed in at once and checks with the backend in the background.

```tsx
import { AuthBar, AuthProvider, createAuth, Private } from '@lndrstrll/pomuku-auth'

const auth = createAuth({ client, app: 'library', onLanguage: (language) => i18n.changeLanguage(language) })

<AuthProvider auth={auth} googleClientId={import.meta.env.VITE_GOOGLE_CLIENT_ID}>
  <AuthBar />                          {/* the sign-in control, for the header */}
  <Private><Notes /></Private>          {/* the page, or the wall */}
  <Private role="admin"><Users /></Private>
</AuthProvider>
```

and in the app's css, next to the ui theme, so that tailwind writes the classes these components use:

```css
@import '@lndrstrll/pomuku-auth/tailwind.css';
```

## the states

| | |
| --- | --- |
| anonymous | nobody is signed in; public pages work |
| signed in, on the list | everything their role (`member` or `admin`) allows |
| signed in, not on the list | google knows them, the app doesn't; private pages say so instead of asking to sign in |

`useAuth()` gives the state (`status`, `authorized`, `role`, `name`, `picture`, `language`) and what to do with it (`startSignIn`, `signOut`, `setLanguage`).

## what it takes care of

- **google's script isn't loaded with the page.** loading it contacts google and sets its cookie, for visitors who may never sign in. it loads when someone clicks "sign in".
- **coming back**: a remembered session opens the app signed in before the backend has said anything. a backend that can't be reached changes nothing; one that no longer knows the session signs the person out. a session about to run out is treated as run out.
- **a session refused on any request** (it ended, or the person was taken off the list) signs the person out there and then.
- **signing out** ends the session on the backend and takes the account's data off the device.
- **the language** saved on the account (`setLanguage`) is what the app opens in on the next device too.
- **the email never reaches the page**: the backend answers with the name, the language and the role.
- **a demo**: `createAuth({ demo: { name: 'sample reader' } })` runs the app as that person, with no backend and no google.

the sign-in itself (`createAuth`) has nothing to do with react, and is tested against a real backend.
