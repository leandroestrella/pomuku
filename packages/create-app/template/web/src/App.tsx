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
import { schema } from '../../server/src/schema'
import { client, items } from './wiring'

/** What the whole app is laid out on: the shared shell, with this app's brand and footer. */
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
          <FooterMascot label={t('app.name')} quiet={status === 'signed-in' && !authorized}>
            <Mascot footer className="w-8 sm:w-10" />
          </FooterMascot>
        ),
      }}
    >
      <Private>
        <Items />
      </Private>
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

function Items() {
  const { t } = useTranslation()
  const { rows, loading, error, refresh } = useTable(items)
  const { run, error: saveError } = useWriteAction()

  if (!rows) return loading ? <LoadingAvatar /> : <RetryNotice onRetry={refresh} />
  const shown = rows.filter((item) => !item.archived)

  return (
    <>
      <HeaderAction>
        <AddItem />
      </HeaderAction>
      <p className="text-muted-foreground mb-3 text-sm">
        {shown.length === 0 ? t('items.empty') : t('items.summary', { done: shown.filter((item) => item.done).length, count: shown.length })}
      </p>
      {error && <p className="text-muted-foreground mb-3 text-xs">{t('common.loadFailed')}</p>}
      {saveError ? (
        <p className="text-destructive mb-3 text-sm">{saveError instanceof OutdatedDataError ? t('data.outdated') : String(saveError)}</p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((item) => (
          <Card key={item.id}>
            <CardHeader>
              <CardTitle className={item.done ? 'text-muted-foreground line-through' : undefined}>{item.name}</CardTitle>
              {item.note && <p className="text-muted-foreground text-sm">{item.note}</p>}
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                <code className="text-muted-foreground text-xs">{item.id}</code>
                {item.pending && <Badge variant="outline">{t('items.waiting')}</Badge>}
              </div>
              <GlyphButton
                variant="outline"
                size="sm"
                glyph={item.done ? '↩️' : '✅'}
                label={item.done ? t('items.markOpen') : t('items.markDone')}
                // the rev says which copy this change was made from: an outdated one is refused
                onClick={() => void run(() => items.update(item.id, { done: !item.done }, item.pending ? undefined : item.rev))}
              />
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  )
}

/** The form checks itself with the schema the backend checks with: one piece of code, both sides. */
function AddItem() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [fields, setFields] = useState({ name: '', note: '' })
  const { run, busy, error } = useWriteAction()

  const checked = validateRow(schema.tables.items, fields, { partial: true })
  const field = (key: keyof typeof fields) => ({ id: key, value: fields[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setFields({ ...fields, [key]: e.target.value }) })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">➕ {t('items.add')}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('items.add')}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(() => items.create(fields), () => {
              setOpen(false)
              setFields({ name: '', note: '' })
            })
          }}
        >
          {(['name', 'note'] as const).map((key) => (
            <div key={key} className="grid gap-1">
              <Label htmlFor={key}>{t(`items.${key}`)}</Label>
              <Input {...field(key)} />
            </div>
          ))}
          {error ? <p className="text-destructive text-sm">{String(error)}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={busy || !checked.ok || !fields.name.trim()}>
              💾 {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
