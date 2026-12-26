/** linkulino, the shared expenses: add, change and remove one, of the household or of a trip. */
import { card, choice, choiceField, date, dateField, day, match, money, num, number, object, oneOf, plain, shortDay, str, text, theOne, type Line } from './common.ts'
import type { AppActions, Field, Kit, Outcome } from './types.ts'

interface Expense {
  id: string
  rev: number
  updatedAt: string
  date: string | null
  description: string | null
  category: string | null
  payer: string | null
  amount: number | null
  splitA: number | null
  splitB: number | null
  notes: string | null
  trip: string | null
}
interface Trip { id: string; name: string; startDate: string | null; traveller: 'A' | 'B' | null }
interface Participant { name: string; persona: 'A' | 'B' }

const HOUSEHOLD = 'household'
/** How many of the latest expenses are offered when nothing says which one. */
const LATEST = 5

/** The first person's share an expense gets unless they say otherwise: all of it for whoever travels alone, half each otherwise. */
const shareOf = (trip: Trip | undefined) => (trip?.traveller === 'A' ? 100 : trip?.traveller === 'B' ? 0 : 50)

export const linkulino: AppActions = {
  name: 'linkulino',
  load: async (app) => {
    const [{ participants }, { rows: categories }, { rows: trips }] = await Promise.all([
      app.get<{ participants: Participant[] }>('/participants'),
      app.get<{ rows: { name: string }[] }>('/categories'),
      app.get<{ rows: Trip[] }>('/trips'),
    ])
    const names = participants.map((one) => one.name)
    // who is A is said by the persona, not by the order
    const [a, b] = (['A', 'B'] as const).map((persona) => participants.find((one) => one.persona === persona)?.name)
    const categoryNames = categories.map((one) => one.name)
    const tripNames = trips.map((one) => one.name)
    const tripNamed = (value: unknown) => trips.find((trip) => trip.name === oneOf(value, tripNames))
    const tripName = (id: string | null) => (id ? (trips.find((trip) => trip.id === id)?.name ?? id) : '')
    const split = (share: number) => (a && b ? `${a} ${share}% · ${b} ${100 - share}%` : '')

    const share = number(
      `how much of it is ${a ?? 'the first person'}'s, in percent, whoever paid. Only if they say how it is split or whom it was for: ` +
      `100 when it was only for ${a ?? 'the first person'}, 0 when it was only for ${b ?? 'the second person'}. Leave out for the usual split`,
    )
    const shareSaid = (value: unknown) => {
      const said = num(value)
      return said !== null && said >= 0 && said <= 100 ? said : null
    }

    /** What can be changed with a tap. An expense taken off its trip is said differently from one that never had one. */
    const fieldsOf = (kit: Kit, noTrip: string): Field[] => {
      const { t } = kit
      const shares = a && b ? [{ label: '50 / 50', value: 50 }, { label: t.allOf(a), value: 100 }, { label: t.allOf(b), value: 0 }] : []
      return [
        { key: 'amount', label: t.amount, type: 'number' },
        dateField(kit, t.date),
        ...(a ? [{ key: 'share', label: t.split, type: 'number' as const, options: shares, question: t.shareOf(a) }] : []),
        choiceField('payer', t.payer, names),
        choiceField('category', t.category, categoryNames),
        choiceField('trip', t.trip, tripNames, { label: t.household, value: noTrip }),
        { key: 'description', label: t.description, type: 'text' },
        { key: 'notes', label: t.notes, type: 'text' },
      ]
    }

    const label = (kit: Kit) => (expense: Expense) =>
      [shortDay(expense.date, kit.language), expense.description, money(expense.amount, kit.language), tripName(expense.trip)].filter(Boolean).join(' · ')

    /** Finds the one expense meant: by its words, narrowed by its day, amount or trip when they gave them. */
    async function theExpense(args: Record<string, unknown>, kit: Kit, then: (expense: Expense) => Outcome): Promise<Outcome> {
      const { rows } = await kit.app.get<{ rows: Expense[] }>('/expenses')
      const words = str(args.find)
      const on = day(args.findDate)
      const cost = num(args.findAmount)
      const trip = tripNamed(args.findTrip)
      const newest = (list: Expense[]) => list.sort((x, y) => (y.date ?? '').localeCompare(x.date ?? '') || y.updatedAt.localeCompare(x.updatedAt))
      let found: Expense[]
      if (!words && !on && cost === null && !trip) found = [...rows].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)).slice(0, LATEST)
      else {
        const narrowed = rows.filter((row) => (!on || row.date === on) && (cost === null || row.amount === cost) && (!trip || row.trip === trip.id))
        found = newest(words ? match(narrowed, words, (row) => [row.description, row.category, row.notes]) : narrowed)
      }
      return theOne(kit, { rows, found, words: words || [on, cost, trip?.name].filter(Boolean).join(' '), label: label(kit) }, then)
    }

    const which = {
      find: text('words from what the expense was for, as they said them; leave out for "the last one"'),
      findDate: date('the day the expense is under now, only if they say it'),
      findAmount: number('what the expense costs now, only if they say it'),
      findTrip: choice('the trip the expense is on now, only if they say it', tripNames),
    }

    return [
      {
        name: 'linkulino_add_expense',
        description:
          'Adds an expense shared by the household or made on a trip, from words or from a photo of a receipt, a bill or a payment. ' +
          'From a receipt take the total paid, the shop as the description and the date printed; one receipt is one expense. ' +
          `Amounts are in euro: if it's in another currency, use ask to have the amount in euro.`,
        parameters: object({
          amount: number('the total, in euro'),
          description: text('what it was for, in a few words'),
          category: choice('the one that fits best', categoryNames),
          payer: choice('who paid, only if they say so', names),
          date: date('the day it was spent, if not today'),
          trip: choice('the trip it was made on, only if they say so', tripNames),
          share,
          notes: text('anything else they want noted'),
        }, ['amount', 'description']),
        run: async (args, kit) => {
          const { t, language } = kit
          const amount = num(args.amount)
          const description = str(args.description)
          if (amount === null || amount <= 0) return { ask: t.howMuch }
          if (!description) return { ask: t.whatFor }
          const payer = oneOf(args.payer, names) || oneOf(kit.person.name, names)
          if (!payer) return { ask: t.whoPaid }
          const trip = tripNamed(args.trip)
          const splitA = shareSaid(args.share) ?? shareOf(trip)
          const expense = {
            date: day(args.date) || kit.today,
            description,
            category: oneOf(args.category, categoryNames) || null,
            payer,
            amount: Math.round(amount * 100) / 100,
            splitA,
            splitB: 100 - splitA,
            notes: str(args.notes) || null,
            trip: trip?.id ?? null,
          }
          return {
            offer: card('linkulino', t.newExpense, [
              [t.description, description], [t.amount, money(expense.amount, language)], [t.date, shortDay(expense.date, language)], [t.category, expense.category],
              [t.payer, payer], [t.split, split(splitA)], [t.trip, trip?.name], [t.notes, expense.notes],
            ]),
            verb: 'add',
            fields: fieldsOf(kit, ''),
            change: {
              app: 'linkulino',
              requests: [{ method: 'POST', path: '/expenses', body: expense }],
              repeatable: true,
              about: `${description}, ${money(expense.amount, language)}`,
            },
          }
        },
      },
      {
        name: 'linkulino_change_expense',
        description: 'Changes an expense already saved: its amount, day, category, who paid, the split, the trip, its words. Give only what changes.',
        parameters: object({
          ...which,
          amount: number('the new amount, in euro'),
          description: text('the new words for it'),
          category: choice('the new category', categoryNames),
          payer: choice('who paid instead', names),
          date: date('the new day'),
          trip: choice(`the trip to move it to; "${HOUSEHOLD}" takes it off its trip`, [...tripNames, HOUSEHOLD]),
          share,
          notes: text('the new notes'),
        }),
        run: (args, kit) => theExpense(args, kit, (expense) => {
          const { t, language } = kit
          const amount = num(args.amount)
          const trip = tripNamed(args.trip)
          const moved = trip ? trip.id : plain(str(args.trip)) === HOUSEHOLD ? null : undefined
          // a trip made alone is all the traveller's, as when an expense is added to it
          const splitA = shareSaid(args.share) ?? (trip?.traveller && trip.id !== expense.trip ? shareOf(trip) : null)
          const said: Partial<Expense> = {
            ...(str(args.description) ? { description: str(args.description) } : {}),
            ...(amount !== null && amount > 0 ? { amount: Math.round(amount * 100) / 100 } : {}),
            ...(day(args.date) ? { date: day(args.date) } : {}),
            ...(oneOf(args.category, categoryNames) ? { category: oneOf(args.category, categoryNames) } : {}),
            ...(oneOf(args.payer, names) ? { payer: oneOf(args.payer, names) } : {}),
            ...(splitA !== null ? { splitA, splitB: 100 - splitA } : {}),
            ...(moved !== undefined ? { trip: moved } : {}),
            ...(str(args.notes) ? { notes: str(args.notes) } : {}),
          }
          if (!Object.keys(said).length) return { ask: t.whatToChange }
          const changed = Object.fromEntries(Object.entries(said).filter(([key, value]) => (expense[key as keyof Expense] ?? null) !== value)) as Partial<Expense>
          if (!Object.keys(changed).length) return { say: t.noChange }
          const words: [string, keyof Expense, (row: Partial<Expense>) => string][] = [
            [t.description, 'description', (row) => row.description ?? ''],
            [t.amount, 'amount', (row) => money(row.amount ?? null, language)],
            [t.date, 'date', (row) => shortDay(row.date ?? null, language)],
            [t.category, 'category', (row) => row.category ?? ''],
            [t.payer, 'payer', (row) => row.payer ?? ''],
            [t.split, 'splitA', (row) => (row.splitA === null || row.splitA === undefined ? '' : split(row.splitA))],
            [t.trip, 'trip', (row) => tripName(row.trip ?? null) || t.household],
            [t.notes, 'notes', (row) => row.notes ?? ''],
          ]
          const lines: Line[] = words.filter(([, key]) => key in changed).map(([name, , shown]) => [name, `${shown(expense) || '—'} → ${shown(changed)}`])
          return {
            offer: card('linkulino', t.changeExpense, [['🧾', label(kit)(expense)], ...lines]),
            verb: 'change',
            fields: fieldsOf(kit, HOUSEHOLD),
            change: {
              app: 'linkulino',
              requests: [{ method: 'PATCH', path: `/expenses/${encodeURIComponent(expense.id)}`, body: { rev: expense.rev, ...changed } }],
              repeatable: false,
              about: changed.description ?? expense.description ?? '',
            },
          }
        }),
      },
      {
        name: 'linkulino_remove_expense',
        description: 'Removes an expense already saved.',
        parameters: object(which),
        run: (args, kit) => theExpense(args, kit, (expense) => ({
          offer: card('linkulino', kit.t.removeExpense, [['🧾', label(kit)(expense)], [kit.t.payer, expense.payer], [kit.t.notes, expense.notes]]),
          verb: 'remove',
          change: {
            app: 'linkulino',
            requests: [{ method: 'DELETE', path: `/expenses/${encodeURIComponent(expense.id)}?rev=${expense.rev}` }],
            repeatable: true,
            about: label(kit)(expense),
          },
        })),
      },
    ]
  },
}
