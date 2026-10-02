/**
 * The example library's schema: what a small app on pomuku declares. The web
 * app would import this same file for its row types and its form validation.
 */
import { boolean, date, defineSchema, integer, list, table, text, threeOf, type RowOf } from '@lndrstrll/pomuku-server/schema'

const books = table({
  tab: 'Catalog',
  columns: {
    title: text('Title', { required: true }),
    author: text('Author'),
    year: integer('Year', { check: (year) => (year < 0 || year > 2100 ? 'must be a year' : null) }),
    languages: list('Language', { oneOf: ['English', 'Italian', 'Spanish'] }),
    owner: text('Owner'),
    borrowed: boolean('Borrowed'),
    loanDate: date('Loan date'),
    archived: boolean('Archived'),
  },
  // a call number, `ORW-198-1950`: the author's surname, the title, the year
  id: ({ row }) => {
    const firstAuthor = (row.author ?? '').split(/[,&;]/)[0]!.trim()
    const surname = firstAuthor.split(/\s+/).pop() ?? ''
    return `${threeOf(surname)}-${threeOf(row.title)}-${String(row.year ?? 0).padStart(4, '0')}`
  },
  label: (row) => row.title,
  // the catalog is public; only people on the allowlist change it
  read: 'public',
  write: 'member',
})

const notes = table({
  tab: 'Notes',
  columns: {
    bookId: text('Book', { required: true }),
    text: text('Note', { required: true }),
  },
})

export const schema = defineSchema({
  tables: { books, notes },
  userColumns: { owner: text('Owner') },
})

export type Book = RowOf<typeof books>
export type Note = RowOf<typeof notes>
