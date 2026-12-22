/**
 * The app's data: each table mirrors a tab of the spreadsheet, column by
 * column, found by header name. The web app imports this same file for its
 * row types and its form validation.
 *
 * After a change here, `npm run migrations` writes the database's next
 * migration.
 */
import { boolean, defineSchema, slugOf, table, text, type RowOf } from '@lndrstrll/pomuku-server/schema'

const items = table({
  tab: 'Items',
  columns: {
    name: text('Name', { required: true }),
    note: text('Note'),
    done: boolean('Done'),
    // a row deleted in the sheet is archived rather than removed, as the table has this column
    archived: boolean('Archived'),
  },
  // minted once, from the name: `buy-milk`, then `buy-milk-2`
  id: ({ row }) => slugOf(row.name) || 'item',
  label: (row) => row.name,
  // public | member | admin; members are the people on the Users tab
  read: 'member',
  write: 'member',
})

export const schema = defineSchema({ tables: { items } })

export type Item = RowOf<typeof items>
