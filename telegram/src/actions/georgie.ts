/** georgie, the library: find, add, archive, lend and take back a book. */
import { escape } from '../telegram.ts'
import { card, choice, choiceField, date, dateField, day, list, match, num, number, object, oneOf, plain, shortDay, str, text, texts, theOne } from './common.ts'
import type { AppActions, Change, Kit, Outcome } from './types.ts'

interface Book {
  id: string
  rev: number
  title: string
  author: string | null
  year: number | null
  borrowed: boolean | null
  borrowerName: string | null
  loanDate: string | null
  archived: boolean | null
}
interface Taxonomies { zones: { themes: { name: string }[] }[]; owners: string[]; languages: string[]; users: string[] }

const SHOWN = 10

const books = async (kit: Kit) => (await kit.app.get<{ rows: Book[] }>('/books')).rows
const named = (book: Book) => [book.title, book.author].filter(Boolean).join(' — ')
const search = (rows: Book[], words: string, exact = true) => match(rows, words, (book) => [book.title, book.author], exact)

/** An isbn whose last digit adds up, or '': one misread from a photo is worse than none. */
export function isbn(value: unknown): string {
  const digits = str(value).toUpperCase().replace(/[^0-9X]/g, '')
  if (/^\d{13}$/.test(digits)) return [...digits].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10 === 0 ? digits : ''
  if (/^\d{9}[\dX]$/.test(digits)) return [...digits].reduce((sum, digit, i) => sum + (digit === 'X' ? 10 : Number(digit)) * (10 - i), 0) % 11 === 0 ? digits : ''
  return ''
}

const patch = (book: Book, fields: Record<string, unknown>): Change => ({
  app: 'georgie',
  requests: [{ method: 'PATCH', path: `/books/${encodeURIComponent(book.id)}`, body: { rev: book.rev, ...fields } }],
  repeatable: false,
  about: named(book),
})

/** Finds the one book meant among those it could be. */
async function theBook(args: Record<string, unknown>, kit: Kit, fits: (book: Book) => boolean, then: (book: Book) => Outcome, otherwise?: (book: Book) => Outcome): Promise<Outcome> {
  const words = str(args.find)
  if (!words && !kit.picked) return { ask: kit.t.whichBook }
  const rows = (await books(kit)).filter((book) => !book.archived)
  const found = search(rows, words)
  const fitting = found.filter(fits)
  if (!kit.picked && !fitting.length && found.length === 1 && otherwise) return otherwise(found[0]!)
  return theOne(kit, { rows, found: fitting, words, label: named }, then)
}

const FIND = text('words from the title or the author that tell which book, as they said them')

export const georgie: AppActions = {
  name: 'georgie',
  load: async (app) => {
    const { taxonomies } = await app.get<{ taxonomies: Taxonomies }>('/taxonomies')
    const themes = taxonomies.zones.flatMap((zone) => zone.themes.map((theme) => theme.name))
    const owners = [...new Set([...taxonomies.owners, ...taxonomies.users])]
    return [
      {
        name: 'georgie_find_books',
        description: 'Looks for books in the home library: whether they have one, where it went, what is on loan. Only reads.',
        parameters: object({
          find: text('words from the title or the author; leave out to list everything that fits `only`'),
          only: choice('narrows the search, if they asked', ['available', 'on loan', 'archived']),
        }),
        run: async (args, kit) => {
          const { t, language } = kit
          const words = str(args.find)
          const only = str(args.only)
          if (!words && !only) return { ask: t.whichBook }
          const rows = (await books(kit)).filter((book) =>
            only === 'archived' ? book.archived : only === 'on loan' ? book.borrowed && !book.archived : only === 'available' ? !book.borrowed && !book.archived : true)
          const found = words ? search(rows, words, false) : rows
          if (!found.length) return { say: escape(t.nothing(words || (only === 'on loan' ? t.onLoan('') : only === 'archived' ? t.archived : t.available))) }
          const lines = found.slice(0, SHOWN).map((book) => {
            const state = book.archived ? t.archived : book.borrowed ? [t.onLoan(book.borrowerName ?? ''), shortDay(book.loanDate, language)].filter(Boolean).join(', ') : t.available
            return `• <b>${escape(book.title)}</b>${book.author ? ` — ${escape(book.author)}` : ''}${book.year ? ` (${book.year})` : ''} · ${escape(state)}`
          })
          return { say: ['📚 <b>georgie</b>', '', ...lines, ...(found.length > SHOWN ? [t.more(found.length - SHOWN)] : [])].join('\n') }
        },
      },
      {
        name: 'georgie_add_book',
        description: 'Adds a book to the home library, from its title or from a photo of its cover or its colophon.',
        parameters: object({
          title: text('the title as printed'),
          author: text('the author or authors, "Name Surname", separated by commas'),
          year: number('the year of this printing, only if said or printed'),
          publisher: text('the publisher, only if said or printed'),
          isbn: text('only if said or printed, digits as they are'),
          language: texts('the language or languages this copy is written in', taxonomies.languages),
          theme: choice('where it is shelved, only if they say so', themes),
          owner: choice('whose book it is, only if they say so', owners),
        }, ['title']),
        run: async (args, kit) => {
          const { t, person, asked } = kit
          const title = str(args.title)
          if (!title) return { ask: t.whichBook }
          const year = num(args.year)
          const book = {
            title,
            author: str(args.author) || null,
            year: year !== null && Number.isInteger(year) && year > 0 && year < 10000 ? year : null,
            publisher: str(args.publisher) || null,
            isbn: isbn(args.isbn) || null,
            language: list(args.language).map((one) => oneOf(one, taxonomies.languages)).filter(Boolean),
            theme: oneOf(args.theme, themes) || null,
            owner: oneOf(args.owner, owners) || oneOf(person.name, owners) || null,
          }
          const twin = (await books(kit)).find((one) => !one.archived && plain(one.title) === plain(title)
            && (!book.author || !one.author || plain(one.author) === plain(book.author)))
          return {
            offer: card('georgie', t.newBook, [
              ['📖', title], [t.author, book.author], [t.year, book.year], [t.publisher, book.publisher], [t.isbn, book.isbn],
              [t.languages, book.language.join(', ')], [t.theme, book.theme], [t.owner, book.owner], [t.cover, asked.photo ? t.coverFromPhoto : ''],
            ], twin ? [t.haveBook(named(twin))] : []),
            verb: 'add',
            fields: [
              { key: 'title', label: t.title, type: 'text' }, { key: 'author', label: t.author, type: 'text' },
              { key: 'year', label: t.year, type: 'number' }, { key: 'publisher', label: t.publisher, type: 'text' },
              { key: 'isbn', label: t.isbn, type: 'text' }, choiceField('language', t.languages, taxonomies.languages, { label: t.none, value: '' }),
              choiceField('theme', t.theme, themes, { label: t.none, value: '' }), choiceField('owner', t.owner, owners),
            ],
            change: {
              app: 'georgie',
              requests: [{ method: 'POST', path: '/books', body: book }],
              repeatable: true,
              ...(asked.photo ? { cover: { path: '/books/{id}/cover', photo: asked.cover || asked.photo } } : {}),
              about: title,
            },
          }
        },
      },
      {
        name: 'georgie_archive_book',
        description: 'Archives a book that left the home library: given away, sold, lost.',
        parameters: object({ find: FIND }, ['find']),
        run: (args, kit) => theBook(args, kit, () => true, (book) =>
          ({ offer: card('georgie', kit.t.archiveBook, [['📖', named(book)]]), verb: 'change', change: patch(book, { archived: true }) })),
      },
      {
        name: 'georgie_lend_book',
        description: 'Notes that a book of the home library is on loan to someone.',
        parameters: object({ find: FIND, borrower: text('who has it now'), date: date('the day it was lent, if not today') }, ['find']),
        run: (args, kit) => {
          const { t } = kit
          const borrower = str(args.borrower)
          const since = day(args.date) || kit.today
          if (!borrower) return Promise.resolve({ ask: t.whoBorrows })
          return theBook(args, kit, (book) => !book.borrowed, (book) => ({
            offer: card('georgie', t.lendBook, [['📖', named(book)], [t.borrower, borrower], [t.since, shortDay(since, kit.language)]]),
            verb: 'change',
            fields: [{ key: 'borrower', label: t.borrower, type: 'text' }, dateField(kit, t.since)],
            change: patch(book, { borrowed: true, borrowerName: borrower, loanDate: since }),
          }), (book) => ({ say: escape(t.alreadyOnLoan(named(book), book.borrowerName ?? '')) }))
        },
      },
      {
        name: 'georgie_return_book',
        description: 'Notes that a book that was on loan is back in the home library.',
        parameters: object({ find: FIND }, ['find']),
        run: (args, kit) => theBook(args, kit, (book) => book.borrowed === true, (book) => ({
          offer: card('georgie', kit.t.returnBook, [['📖', named(book)], [kit.t.borrower, book.borrowerName]]),
          verb: 'change',
          change: patch(book, { borrowed: false, borrowerName: null, loanDate: null }),
        }), (book) => ({ say: escape(kit.t.notOnLoan(named(book))) })),
      },
    ]
  },
}
