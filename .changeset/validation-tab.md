---
'@lndrstrll/pomuku-server': minor
---

the sync's validation tab can be named in the schema, `validationTab` (`Validation` when not given), for a sheet that already has a tab of that name for something else. a name that is one of the tabs the sync reads is refused. the sheet's sync menu (`sheet-script/Code.js`) names the tab it was given: push it to the sheets again to see it.
