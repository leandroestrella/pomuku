/** cibetti, the kitchen: the shopping list, and recipes from a link or a text. */
import { escape } from '../telegram.ts'
import { card, choice, list, match, num, number, object, plain, str, text, texts } from './common.ts'
import type { AppActions, Kit } from './types.ts'

const UNITS = ['mg', 'g', 'kg', 'oz', 'lb', 'ml', 'cl', 'dl', 'l', 'tsp', 'tbsp', 'cup', 'floz', 'pcs', 'pinch']
/** "Some of it": what cibetti calls an amount nobody gave. */
const SOME = 'qb'

interface Grocery { id: string; rev: number; item: string; qty: number | null; unit: string | null; checked: boolean | null }
interface Ingredient { id: string; name: string; nameIt: string | null; nameEs: string | null; aliases: string[] | null; archived: boolean | null }
interface Recipe { title: string; servings: number | null; course: string; ingredients: { item: string }[]; steps: unknown[] }

/** A recipe already read, kept so that changing its title or servings doesn't read it again. */
interface Memo { source: string; recipe: Recipe | null }

/** The recipe a link or a text holds, read by cibetti itself; null when there's none, or the page can't be read. */
const recipeOf = (link: string, words: string, kit: Kit): Promise<Recipe | null> =>
  kit.app.send<{ recipe: Recipe | null }>('POST', '/import/draft', link ? { url: link } : { text: words }).then(
    ({ recipe }) => recipe,
    (error: Error) => {
      // the person may still have the recipe's text to paste
      if (error.message.startsWith('page unreadable')) return null
      throw error
    },
  )

const groceries = async (kit: Kit) => (await kit.app.get<{ rows: Grocery[] }>('/grocery')).rows
const withAmount = (item: string, amount: number | null, unit: string | null) =>
  amount === null ? item : `${item} (${unit === 'pcs' || !unit ? amount : `${amount} ${unit}`})`
const shown = (row: Grocery) => withAmount(row.item, row.qty, row.unit)

/**
 * Finds what the catalog calls an item, by one of its exact names in any
 * language, so the line gets its aisle and adds up with one already there. A
 * word two ingredients share is left alone rather than guessed.
 */
function catalogOf(ingredients: Ingredient[]) {
  const ids = new Map<string, string | null>()
  for (const one of ingredients) {
    if (one.archived) continue
    for (const word of new Set([one.name, one.nameIt, one.nameEs, ...(one.aliases ?? [])].map((name) => plain(name ?? '')).filter(Boolean))) {
      ids.set(word, ids.has(word) && ids.get(word) !== one.id ? null : one.id)
    }
  }
  return (item: string) => ids.get(plain(item)) ?? null
}

export const cibetti: AppActions = {
  name: 'cibetti',
  load: async () => [
    {
      name: 'cibetti_read_groceries',
      description: 'Shows the shopping list. Only reads.',
      parameters: object({}),
      run: async (_args, kit) => {
        const { t } = kit
        const rows = await groceries(kit)
        const open = rows.filter((row) => !row.checked)
        const ticked = rows.length - open.length
        const head = '🦉 <b>cibetti</b>\n\n'
        const foot = ticked ? `\n\n<i>${t.ticked(ticked)}</i>` : ''
        return { say: head + (open.length ? open.map((row) => `• ${escape(shown(row))}`).join('\n') : t.emptyList) + foot }
      },
    },
    {
      name: 'cibetti_add_groceries',
      description: 'Adds things to the shopping list: they ran out of something, or have to buy it.',
      parameters: object({
        items: {
          type: 'array',
          description: 'one entry for each thing',
          items: object({
            item: text('its name alone, in the language they used, with no amount'),
            amount: number('how much, only if they say it'),
            unit: choice('the unit of the amount; pcs for a count', UNITS),
          }, ['item']),
        },
      }, ['items']),
      run: async (args, kit) => {
        const { t } = kit
        const { rows } = await kit.app.get<{ rows: Ingredient[] }>('/ingredients')
        const idOf = catalogOf(rows)
        const lines = (Array.isArray(args.items) ? args.items : []).flatMap((entry: Record<string, unknown> | null) => {
          const item = str(entry?.item)
          if (!item) return []
          const amount = num(entry?.amount)
          const unit = UNITS.includes(str(entry?.unit)) ? str(entry?.unit) : 'pcs'
          const counted = amount !== null && amount > 0
          return [{ item, ingredientId: idOf(item), qty: { amount: counted ? amount : null, unit: counted ? unit : SOME } }]
        })
        if (!lines.length) return { ask: t.whatToBuy }
        const names = lines.map((line) => withAmount(line.item, line.qty.amount, line.qty.unit))
        return {
          offer: card('cibetti', t.addGroceries, names.map((name) => ['🛒', name])),
          verb: 'add',
          change: { app: 'cibetti', requests: [{ method: 'POST', path: '/kitchen/grocery', body: { lines } }], repeatable: false, about: names.join(', ') },
        }
      },
    },
    {
      name: 'cibetti_remove_groceries',
      description: 'Takes things off the shopping list: they bought them, or no longer need them.',
      parameters: object({ items: texts('the name of each thing, as they said it'), all: { type: 'boolean', description: 'true only when they want the whole list emptied' } }),
      run: async (args, kit) => {
        const { t } = kit
        const wanted = list(args.items)
        if (!wanted.length && args.all !== true) return { ask: t.whatToRemove }
        const rows = await groceries(kit)
        const open = rows.filter((row) => !row.checked)
        const going = new Map<string, Grocery>()
        const missing: string[] = []
        if (args.all === true) for (const row of rows) going.set(row.id, row)
        for (const words of args.all === true ? [] : wanted) {
          const found = match(open, words, (row) => [row.item])
          if (!found.length) missing.push(words)
          for (const row of found) going.set(row.id, row)
        }
        if (!going.size) return { say: missing.length ? escape(t.notOnList(missing.join(', '))) : t.emptyList }
        const leaving = [...going.values()]
        return {
          offer: card('cibetti', t.removeGroceries, leaving.map((row) => ['🛒', shown(row)]), missing.length ? [t.notOnList(missing.join(', '))] : []),
          verb: 'remove',
          change: {
            app: 'cibetti',
            requests: leaving.map((row) => ({ method: 'DELETE', path: `/grocery/${encodeURIComponent(row.id)}?rev=${row.rev}` })),
            repeatable: true,
            about: leaving.map((row) => row.item).join(', '),
          },
        }
      },
    },
    {
      name: 'cibetti_add_recipe',
      description: 'Saves a recipe from its link or from the text of the recipe they sent. The bot reads the link or the text itself: don’t copy it here.',
      parameters: object({
        link: text('the recipe’s address, if they sent one'),
        dictated: text('only for a voice note: the whole recipe as they said it'),
        servings: number('for how many, only if they say it'),
        title: text('what to call it, only if they say it'),
      }),
      run: async (args, kit) => {
        const { t, asked } = kit
        const link = /^https?:\/\//i.test(str(args.link)) ? str(args.link) : asked.link
        const words = str(args.dictated) || asked.text
        if (!link && !words) return { ask: t.recipeSource }
        const source = link || words
        // an answer to "how many servings?" comes after the recipe's own text
        const known = kit.memo as Memo | undefined
        const memo: Memo = known && source.startsWith(known.source) ? known : { source, recipe: await recipeOf(link, words, kit) }
        if (!memo.recipe) return { ask: t.recipeUnreadable }
        const said = num(args.servings)
        const servings = said !== null && said > 0 ? said : memo.recipe.servings
        if (!servings) return { ask: t.howManyServings, memo }
        const recipe = { ...memo.recipe, servings, title: str(args.title) || memo.recipe.title }
        return {
          offer: card('cibetti', t.newRecipe, [
            ['🍽️', recipe.title], [t.course, recipe.course], [t.servings, servings],
            [t.ingredients, recipe.ingredients.map((line) => line.item).join(', ')], [t.steps, recipe.steps.length], [t.link, link],
          ]),
          verb: 'add',
          memo,
          fields: [{ key: 'title', label: t.title, type: 'text' }, { key: 'servings', label: t.servings, type: 'number' }],
          change: { app: 'cibetti', requests: [{ method: 'POST', path: '/cookbook', body: { recipe } }], repeatable: false, about: recipe.title },
        }
      },
    },
  ],
}
