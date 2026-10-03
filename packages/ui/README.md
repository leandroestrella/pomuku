# @lndrstrll/pomuku-ui

what the apps look like, kept in one place: the [shadcn](https://ui.shadcn.com) components they use, a theme each app overrides, the loading, busy and retry states, and the page shell.

## the theme

```css
/* the app's index.css */
@import 'tailwindcss';
@import '@lndrstrll/pomuku-ui/theme.css';
@import '@lndrstrll/pomuku-ui/font-geist.css';   /* the default font; left out by an app that brings its own */

/* what makes the app itself */
:root { --primary: oklch(0.45 0.12 155); --pomuku-font: 'Fraunces Variable', serif; }
.dark { --primary: oklch(0.8 0.12 155); }
```

the theme holds every token the components read (`--background`, `--primary`, `--radius`, …), in a light and a dark set. an app changes a token, never a component.

everything reads in lowercase, including what comes from the app's data. it's display only: what was typed is kept as typed, and inputs, code and anything marked `normal-case` are left alone. an app that shows text as typed sets `--pomuku-case: none`.

the mascot is the app's too: `<MascotProvider images={{ still, footer, large }}>` gives it to every loading state, wall and footer. only `still` is needed.

## what's in it

| | |
| --- | --- |
| components | alert-dialog, badge, button, card, checkbox, command, dialog, dropdown-menu, input, input-group, label, popover, select, separator, sheet, skeleton, textarea, toggle, toggle-group, tooltip, and `cn` |
| `AppShell` | the page: a sticky header (brand and navigation, then the page's main action beside the sign-in control, then the page's own toolbar) and a sticky footer, both sliding away while scrolling down. a page fills the header with `<HeaderAction>` and `<SubHeader>` |
| `NavGlyph`, `GlyphButton` | an emoji in place of a word, the word kept as the accessible name and shown in a tooltip |
| `LoadingAvatar`, `LoadingDots`, `LoadingOverlay` | the mascot with a speech bubble, wherever a page waits |
| `BusyProvider`, `useWriteAction` | one overlay for the whole app while a save is under way, however many there are; `run(save)` handles busy, error and the `finally` |
| `RetryNotice` | for data that couldn't be reached: not "nothing here", but "try again" |
| `LanguageSwitcher` | the flag menu |
| `Mascot`, `FooterMascot` | the mascot, and its hover in the footer, which stays shut while something more important is on screen |

the texts these show (loading, try again, change language) come from [@lndrstrll/pomuku-i18n](../i18n/README.md), so the app has to be inside an i18next provider.

## where the components come from

they are shadcn's, as cibetti had them, with georgie's and flax's added. one difference from cibetti: the default button is the stock one, in the theme's `--primary`, where cibetti had made it grey. an app that wants the grey sets `--primary`.
