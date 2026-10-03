// @vitest-environment happy-dom
import { createI18n } from '@lndrstrll/pomuku-i18n'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vitest'
import { AppShell, BusyProvider, HeaderAction, LoadingAvatar, LoadingOverlay, Mascot, MascotProvider, NavGlyph, RetryNotice, SubHeader, TooltipProvider, useLoadingAvatarShown, useWriteAction } from './index.js'

afterEach(cleanup)
const i18n = createI18n({ app: 'test', resources: { en: {}, it: {}, es: {} }, language: 'it' })
const within = (children: ReactNode) => (
  <I18nextProvider i18n={i18n}>
    <TooltipProvider>
      <BusyProvider>{children}</BusyProvider>
    </TooltipProvider>
  </I18nextProvider>
)

describe('a save', () => {
  function Saver({ save }: { save: () => Promise<string> }) {
    const { run, busy, error } = useWriteAction()
    return (
      <>
        <button onClick={() => void run(save, (result) => (document.title = result))}>go</button>
        <p>{busy ? 'saving' : 'idle'}</p>
        {error ? <p>failed: {String(error)}</p> : null}
        <LoadingOverlay />
      </>
    )
  }

  it('raises the overlay while it is under way, and lowers it when it ends', async () => {
    let finish!: (value: string) => void
    render(within(<Saver save={() => new Promise<string>((resolve) => (finish = resolve))} />))
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(screen.getByText('go'))
    expect(screen.getByRole('status').textContent).toContain('un attimo')
    expect(screen.getByText('saving')).toBeTruthy()
    await act(async () => finish('saved'))
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.title).toBe('saved')
  })

  it('keeps the reason when it fails, and still lowers the overlay', async () => {
    render(within(<Saver save={() => Promise.reject(new Error('no'))} />))
    await act(async () => void fireEvent.click(screen.getByText('go')))
    expect(screen.getByText('failed: Error: no')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('the mascot', () => {
  it('is nothing in an app that has none', () => {
    const { container } = render(<Mascot />)
    expect(container.innerHTML).toBe('')
  })

  it('uses the picture for each place, falling back to the still, which is also what less motion gets', () => {
    const { container } = render(
      <MascotProvider images={{ still: '/still.png', footer: '/footer.gif' }}>
        <Mascot />
        <Mascot large />
        <Mascot footer />
      </MascotProvider>,
    )
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(['/still.png', '/still.png', '/footer.gif'])
    expect(container.querySelector('source')!.getAttribute('media')).toBe('(prefers-reduced-motion: reduce)')
    expect(container.querySelector('source')!.getAttribute('srcset')).toBe('/still.png')
  })

  it('lets the rest of the page know while a loading one is on screen', () => {
    function Probe() {
      return <p>{useLoadingAvatarShown() ? 'loading shown' : 'nothing loading'}</p>
    }
    const { rerender } = render(within(<><Probe /><LoadingAvatar /></>))
    expect(screen.getByText('loading shown')).toBeTruthy()
    rerender(within(<Probe />))
    expect(screen.getByText('nothing loading')).toBeTruthy()
  })
})

it('offers another try when the data could not be reached', () => {
  let tries = 0
  render(within(<RetryNotice onRetry={() => tries++} />))
  expect(screen.getByText('non riesco a raggiungere i dati dell’app. forse è solo la connessione.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'riprova' }))
  expect(tries).toBe(1)
})

it("puts a page's toolbar and main action inside the shell's header, and names its glyphs", async () => {
  await act(async () => void render(
    within(
      <AppShell
        brand={<a href="/">library</a>}
        nav={<NavGlyph label="history"><a href="/history">🕘</a></NavGlyph>}
        account={<span>signed out</span>}
        footer={{ center: <span>mascot</span> }}
      >
        <SubHeader><input placeholder="filter" /></SubHeader>
        <HeaderAction><button>add book</button></HeaderAction>
        <p>the page</p>
      </AppShell>,
    ),
  ))
  const header = document.querySelector('header')!
  expect(header.querySelector('input')!.getAttribute('placeholder')).toBe('filter')
  expect(header.textContent).toContain('add book')
  expect(document.querySelector('main')!.textContent).toBe('the page')
  expect(screen.getByRole('link', { name: 'history' }).getAttribute('href')).toBe('/history')
  expect(document.querySelector('footer')!.textContent).toBe('mascot')
})
