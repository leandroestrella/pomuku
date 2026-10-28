---
'@lndrstrll/pomuku-server': minor
---

a pull compares at most 100 rows of a tab per request, set with the app's `syncPullRows`, to stay inside the free plan's 10 ms of cpu: a larger tab is looked at a part per run of the sync. a tab that fits in one part is read as before.
