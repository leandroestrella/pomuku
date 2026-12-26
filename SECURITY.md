# Security

## Reporting a problem

Please report it in private, not in a public issue: on this repo's page on GitHub, open **Security**, then **Report a vulnerability**. If that button isn't there, open an issue that only asks for a private contact, with no details of the problem.

Say what you found, where, and how to reproduce it. pomuku is kept by one person in their spare time: expect a first answer within about a week. Once it's fixed you'll be credited, if you'd like to be.

Please test on a copy of your own (`npm create @lndrstrll/pomuku` makes one), never on someone else's running app or data.

## What gets fixed

The latest version of the packages on npm. A fix goes out as a new version, and the apps that use pomuku take it from there.

## What an app on pomuku relies on

- **the sheet is trusted.** whoever can edit the spreadsheet can change its Users tab, and so decide who gets in and who is an admin. share it only with people who may do that.
- **a sign-in is kept on the device**, in the browser's own storage, for 30 days unless the app says otherwise. signing out ends it on the backend too and takes the account's data off the device. a content security policy in the built page keeps other scripts from running and from sending it elsewhere.
- **an access token is shown once** and kept only as a hash. a read token never writes, no token is ever an admin, and each is held to a number of requests a minute and rows written a day.
- **anyone can call the backend's open addresses**, and each call counts towards the hosting plan's daily requests. nothing in pomuku stops someone from using those up; cloudflare's own rate limiting rules can, on a domain of yours.
