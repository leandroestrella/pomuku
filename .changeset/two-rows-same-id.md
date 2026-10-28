---
'@lndrstrll/pomuku-server': patch
---

two rows added at the same moment that mint the same id both get in: the second gets the next free id (`-2`), where it answered a server error. an id given by the caller that is taken stays a 409. a save in the app that takes an id the sheet sync minted during a pull no longer folds the sheet's row into the app's: the sheet's row gets another id at the next pull.
