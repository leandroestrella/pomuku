---
'@lndrstrll/create-pomuku': patch
---

a new app's web part builds again from a fresh install: it names `i18next` 26 itself, the version pomuku's i18n package uses. react-i18next takes any later one, so npm had started to install 27 next to it, and the two didn't match in type. an app made with 0.2.0 needs the same line, `"i18next": "^26.3.6"`, in `web/package.json`.
