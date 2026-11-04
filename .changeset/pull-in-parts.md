---
'@lndrstrll/pomuku-server': minor
---

a pull compares at most 50 rows of a tab per request, set with the app's `syncPullRows`, to stay inside the free plan's 10 ms of cpu: a larger tab is looked at a part per run of the sync, so the sheet's "sync now" takes a few more requests on a large tab. a tab that fits in one part is read as before. measured on two real sheets: 5–9 ms per part, where a whole 380-row tab took 20–23 ms.
