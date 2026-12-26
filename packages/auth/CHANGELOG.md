# @lndrstrll/pomuku-auth

## 0.3.0

### Patch Changes

- @lndrstrll/pomuku-data@0.3.0
- @lndrstrll/pomuku-ui@0.3.0

## 0.2.2

### Patch Changes

- what someone may not see stays unseen in more places. nothing to do in an app but take the version.

  - server: `/history` and the assistants' `history_list` leave out changes to any table the reader may not read, not only to the allowlist's. `/sync/visit`, open to anyone, no longer says why google refused; the reason goes to the worker's log, and "sync now" still shows it. someone removed from the sheet's users tab has their sign-ins ended for good, as when an admin removes them in the app. a sign-in request over 16 KB is refused (413). every answer says `cache-control: no-store`, unless the app set its own, and `x-content-type-options: nosniff`.
  - data: signing out drops every copy the account left on the device, not only those of pages opened since the page loaded. signing in as someone else without signing out does the same, and a read still on its way when the account changes is not kept. `client.forget(account)` drops one account's copies.
  - auth: a sign-in that ran out while the app was closed takes the account's copies off the device, as signing out does.
  - create-pomuku: a new app's sheet script is pushed with clasp 3.

- Updated dependencies
  - @lndrstrll/pomuku-data@0.2.2
  - @lndrstrll/pomuku-ui@0.2.2

## 0.2.1

### Patch Changes

- @lndrstrll/pomuku-data@0.2.1
- @lndrstrll/pomuku-ui@0.2.1

## 0.2.0

### Patch Changes

- @lndrstrll/pomuku-data@0.2.0
- @lndrstrll/pomuku-ui@0.2.0
