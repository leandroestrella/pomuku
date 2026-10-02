import { AuthBar, Private, useAuth } from '@lndrstrll/pomuku-auth'
import { OutdatedDataError } from '@lndrstrll/pomuku-data'
import { useOnline, usePending, useTable } from '@lndrstrll/pomuku-data/react'
import { validateRow } from '@lndrstrll/pomuku-server/schema'
import {
  AppShell, Badge, Button, Card, CardContent, CardHeader, CardTitle, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  DialogTrigger, FooterMascot, GlyphButton, HeaderAction, Input, Label, LanguageSwitcher, LoadingAvatar, Mascot, RetryNotice, useWriteAction,
} from '@lndrstrll/pomuku-ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { schema } from '../../src/schema'
import { books, client, notes } from './wiring'

/** What the whole app is laid out on: the shared shell, with this app's brand, glyphs and footer. */
export function App() {
  const { t } = useTranslation()
  const { setLanguage, status, authorized } = useAuth()
  return (
    <AppShell
      brand={
        <a href="/" className="min-w-0">
          <h1 className="truncate text-lg leading-none font-semibold sm:text-xl">{t('app.name')}</h1>
          <p className="text-muted-foreground hidden truncate text-xs sm:block">{t('app.tagline')}</p>
        </a>
      }
      nav={<LanguageSwitcher onChange={(language) => void setLanguage(language)} />}
      account={<AuthBar />}
      footer={{
        left: <Unsent />,
        center: (
          <FooterMascot label={t('nav.about')} quiet={status === 'signed-in' && !authorized}>
            <a href="https://github.com/leandroestrella/pomuku">
              <Mascot footer className="w-8 sm:w-10" />
            </a>
          </FooterMascot>
        ),
      }}
    >
      <Catalog />
      <section className="mt-10">
        <h2 className="mb-3 text-base font-medium">{t('notes.heading')}</h2>
        <Private>
          <Notes />
        </Private>
      </section>
    </AppShell>
  )
}

/** Says when the device is offline, and how many changes are waiting to be sent. */
function Unsent() {
  const { t } = useTranslation()
  const online = useOnline(client)
  const pending = usePending(client)
  if (online && pending.length === 0) return null
  return (
    <span className="text-muted-foreground text-xs">
      {[!online && t('data.offline'), pending.length > 0 && t('data.pending', { count: pending.length })].filter(Boolean).join(' · ')}
    </span>
  )
}

function Catalog() {
  const { t } = useTranslation()
  const { authorized } = useAuth()
  const { rows, loading, error, refresh } = useTable(books)
  const { run, error: saveError } = useWriteAction()

  if (!rows) return loading ? <LoadingAvatar /> : <RetryNotice onRetry={refresh} />

  return (
    <>
      {authorized && (
        <HeaderAction>
          <AddBook />
        </HeaderAction>
      )}
      <p className="text-muted-foreground mb-3 text-sm">{t('books.count', { count: rows.length })}</p>
      {error && <p className="text-muted-foreground mb-3 text-xs">{t('common.loadFailed')}</p>}
      {saveError ? (
        <p className="text-destructive mb-3 text-sm">{saveError instanceof OutdatedDataError ? t('data.outdated') : String(saveError)}</p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((book) => (
          <Card key={book.id}>
            <CardHeader>
              <CardTitle>{book.title}</CardTitle>
              <p className="text-muted-foreground text-sm">{[book.author, book.year].filter(Boolean).join(' · ')}</p>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                <code className="text-muted-foreground text-xs">{book.id}</code>
                {book.borrowed && <Badge variant="secondary">{t('books.onLoan')}</Badge>}
                {book.pending && <Badge variant="outline">{t('books.waiting')}</Badge>}
              </div>
              {authorized && (
                <GlyphButton
                  variant="outline"
                  size="sm"
                  glyph={book.borrowed ? '📥' : '📤'}
                  label={book.borrowed ? t('books.takeBack') : t('books.lend')}
                  // the rev says which copy this change was made from: an outdated one is refused
                  onClick={() => void run(() => books.update(book.id, { borrowed: !book.borrowed }, book.pending ? undefined : book.rev))}
                />
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  )
}

/**
 * The form checks itself with the schema the backend checks with, and shows
 * the id the backend will give, from the same rule: one piece of code, both
 * sides.
 */
function AddBook() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [fields, setFields] = useState({ title: '', author: '', year: '' })
  const { run, busy, error } = useWriteAction()
  const table = schema.tables.books

  const values = { title: fields.title, author: fields.author, year: fields.year.trim() === '' ? null : Number(fields.year) }
  const checked = validateRow(table, values, { partial: true })
  // a field still empty isn't shown as wrong; the save button waits for it instead
  const problems = checked.ok ? {} : Object.fromEntries(checked.errors.filter((e) => fields[e.field as keyof typeof fields]?.trim()).map((e) => [e.field, e.message]))
  const preview = checked.ok && fields.title.trim() ? String(table.id?.({ row: checked.value, taken: async () => false })) : ''
  const field = (key: keyof typeof fields) => ({ id: key, value: fields[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setFields({ ...fields, [key]: e.target.value }) })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">📗 {t('books.add')}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('books.add')}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(() => books.create(values), () => {
              setOpen(false)
              setFields({ title: '', author: '', year: '' })
            })
          }}
        >
          {(['title', 'author', 'year'] as const).map((key) => (
            <div key={key} className="grid gap-1">
              <Label htmlFor={key}>{t(`books.${key}`)}</Label>
              <Input {...field(key)} inputMode={key === 'year' ? 'numeric' : undefined} aria-invalid={Boolean(problems[key])} />
              {problems[key] && <p className="text-destructive text-xs">{problems[key]}</p>}
            </div>
          ))}
          {preview && (
            <p className="text-muted-foreground text-xs">
              {t('books.idPreview')} <code>{preview}</code>
            </p>
          )}
          {error ? <p className="text-destructive text-sm">{String(error)}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={busy || !checked.ok || !fields.title.trim()}>
              💾 {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Notes() {
  const { t } = useTranslation()
  const { rows, loading, refresh } = useTable(notes)
  if (!rows) return loading ? <LoadingAvatar /> : <RetryNotice onRetry={refresh} />
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">{t('notes.empty')}</p>
  return (
    <ul className="grid gap-2">
      {rows.map((note) => (
        <li key={note.id} className="text-sm">
          <code className="text-muted-foreground mr-2 text-xs">{note.bookId}</code>
          {note.text}
        </li>
      ))}
    </ul>
  )
}
