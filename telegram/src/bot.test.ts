import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ME, testBot } from './testing.ts'
import { webhookSecret } from './telegram.ts'
import worker from './worker.ts'

const BOOKS = [
  { id: 'DUN-1', rev: 3, title: 'Dune', author: 'Frank Herbert', year: 1965, borrowed: false, borrowerName: null, loanDate: null, archived: false },
  { id: 'DUN-2', rev: 1, title: 'Dune Messiah', author: 'Frank Herbert', year: 1969, borrowed: true, borrowerName: 'Ada', loanDate: '2026-11-02', archived: false },
  { id: 'OLD-1', rev: 1, title: 'Emma', author: 'Jane Austen', year: null, borrowed: false, borrowerName: null, loanDate: null, archived: true },
]
const EXPENSES = [
  { id: 'e1', rev: 4, updatedAt: '2026-12-20T10:00:00Z', date: '2026-12-20', description: 'pizza', category: 'Cibo', payer: 'leandro', amount: 18.5, splitA: 50, splitB: 50, notes: null, trip: null },
  { id: 'e2', rev: 1, updatedAt: '2026-12-24T10:00:00Z', date: '2026-12-24', description: 'pizza', category: 'Cibo', payer: 'maria', amount: 22, splitA: 50, splitB: 50, notes: null, trip: null },
]
const APPLICATIONS = [
  { id: 'APP-1', rev: 2, status: 'Draft', company: 'Northwind', role: 'Product Manager', appliedAt: null, urlPrimary: 'https://jobs.example/pm?ref=x', urlSecondary: null, updatedAt: '2026-12-01T00:00:00Z' },
]
const GROCERIES = [
  { id: 'g1', rev: 1, item: 'latte', qty: 1, unit: 'l', checked: false },
  { id: 'g2', rev: 2, item: 'uova', qty: 6, unit: 'pcs', checked: false },
  { id: 'g3', rev: 1, item: 'pane', qty: null, unit: 'qb', checked: true },
]
const APPS = {
  'georgie GET /taxonomies': { taxonomies: { zones: [{ themes: [{ name: 'Dystopia' }] }], owners: ['leandro', 'maria'], languages: ['English', 'Italian'], users: ['leandro'] } },
  'georgie GET /books': { rows: BOOKS },
  'georgie POST /books': { status: 201, row: { id: 'NEW-1' } },
  'georgie POST /books/NEW-1/cover': {},
  'georgie PATCH /books/DUN-1': { row: {} },
  'georgie PATCH /books/DUN-2': { row: {} },
  'linkulino GET /participants': { participants: [{ name: 'leandro', persona: 'B' }, { name: 'maria', persona: 'A' }] },
  'linkulino GET /categories': { rows: [{ name: 'Cibo' }, { name: 'Trasporti' }] },
  'linkulino GET /trips': { rows: [{ id: 'kbh', name: 'København', startDate: null, traveller: 'B' }] },
  'linkulino GET /expenses': { rows: EXPENSES },
  'linkulino POST /expenses': { status: 201, row: { id: 'x' } },
  'linkulino PATCH /expenses/e1': { row: {} },
  'linkulino DELETE /expenses/e1?rev=4': {},
  'flax GET /applications': { rows: APPLICATIONS },
  'flax POST /tracker': { status: 201, row: { id: 'APP-2' } },
  'flax PATCH /tracker/APP-1': {},
  'cibetti GET /grocery': { rows: GROCERIES },
  'cibetti GET /ingredients': { rows: [
    { id: 'milk', name: 'milk', nameIt: 'latte', nameEs: 'leche', aliases: ['whole milk'], archived: false },
    { id: 'pepper', name: 'pepper', nameIt: 'pepe', nameEs: null, aliases: [], archived: false },
    { id: 'bell-pepper', name: 'bell pepper', nameIt: 'peperone', nameEs: null, aliases: ['pepper'], archived: false },
  ] },
  'cibetti POST /kitchen/grocery': {},
  'cibetti DELETE /grocery/g1?rev=1': {},
  'cibetti DELETE /grocery/g2?rev=2': {},
  'cibetti POST /cookbook': {},
}

let bot: Awaited<ReturnType<typeof testBot>>
beforeEach(async () => {
  bot = await testBot({ ...APPS })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  await bot.dispose()
})

describe('who and what it answers', () => {
  it('ignores whoever is not listed, and any group', async () => {
    await bot.write('hello', [], 222)
    await bot.write({ text: 'hello', chat: { id: -5, type: 'group' } })
    expect([bot.sent, bot.model.asked]).toEqual([[], []])
    expect(vi.mocked(console.warn).mock.calls.flat().join()).not.toContain('hello')
  })

  it('answers nobody when the list has a mistake, and logs what it is and who wrote', async () => {
    bot.settings({ PEOPLE: '123456789' })
    await bot.write('hello')
    expect(bot.sent).toEqual([])
    expect(vi.mocked(console.error).mock.calls.flat()).toEqual(['PEOPLE must be a list'])
    expect(vi.mocked(console.warn).mock.calls.flat().join()).toContain(String(ME))
  })

  it('says what the person can do, in the apps they have', async () => {
    bot.settings({ FLAX_URL: '', PEOPLE: JSON.stringify([{ telegram: ME, name: 'leandro', language: 'it', tokens: { georgie: 'pmt_g', flax: 'pmt_f' } }]) })
    const { text } = await bot.write('/start')
    expect(text).toContain('cercare, aggiungere')
    expect(text).not.toMatch(/flax|linkulino/)
  })

  it('deals with a delivery once, however often it comes', async () => {
    const update = { update_id: 9000, message: { message_id: 1, chat: { id: ME, type: 'private' }, from: { id: ME }, text: '/start' } }
    await bot.handle(update)
    await bot.handle(update)
    expect(bot.sent).toHaveLength(1)
  })

  it('says so when the model is not answering, and never shows its error', async () => {
    bot.model.down = true
    expect((await bot.write('buy milk')).text).toContain('AI model isn’t answering')
  })

  it('works with the other apps while one is down', async () => {
    bot.apps['georgie GET /taxonomies'] = 'silent'
    expect((await bot.write('list', [['cibetti_read_groceries', {}]])).text).toContain('latte')
    expect(bot.model.asked[0].systemInstruction.parts[0].text).toContain('Not answering right now')
  })

  it('sends the model no rows of the apps', async () => {
    await bot.write('pizza was 20', [['linkulino_change_expense', { find: 'pizza', findAmount: 18.5, amount: 20 }]])
    expect(JSON.stringify(bot.model.asked)).not.toMatch(/Herbert|18\.5|Northwind/)
  })
})

describe('a change', () => {
  const add = ['georgie_add_book', { title: 'Persuasion', author: 'Jane Austen' }] as [string, object]

  it('waits for the tap, and is made once', async () => {
    const shown = await bot.write('add persuasion', [add])
    expect(shown.text).toContain('Persuasion')
    expect(bot.written()).toEqual([])
    await Promise.all([bot.tap('add', shown), bot.tap('add', shown)])
    expect(bot.written()).toHaveLength(1)
    expect(bot.written()[0]).toMatchObject({ path: '/books', body: { title: 'Persuasion', owner: 'leandro' }, token: 'bearer pmt_g', id: expect.stringMatching(/^telegram-\w+-0$/) })
    expect(bot.last().text).toBe('✅ georgie, done: Persuasion')
    expect(await bot.kept()).toEqual([])
  })

  it('is dropped on request, and an old button then does nothing', async () => {
    const shown = await bot.write('add persuasion', [add])
    expect((await bot.tap('drop')).text).toContain('dropped')
    expect((await bot.tap('add', shown)).text).toContain('already answered')
    expect(bot.written()).toEqual([])
  })

  it('can be tapped again with the same id when no answer came', async () => {
    bot.apps['georgie POST /books'] = 'silent'
    await bot.write('add persuasion', [add])
    expect((await bot.tap('add')).text).toContain('tap again')
    bot.apps['georgie POST /books'] = { status: 201, row: { id: 'NEW-1' } }
    expect((await bot.tap('add')).text).toContain('done')
    const [first, second] = bot.written()
    expect(second!.id).toBe(first!.id)
  })

  it('is not offered again when it might be made twice', async () => {
    bot.apps['cibetti POST /kitchen/grocery'] = 'silent'
    await bot.write('buy milk', [['cibetti_add_groceries', { items: [{ item: 'latte' }] }]])
    const after = await bot.tap('add')
    expect([after.text.includes('can’t tell whether'), after.buttons]).toEqual([true, []])
  })

  it('passes on why the app refused', async () => {
    bot.apps['georgie PATCH /books/DUN-1'] = { status: 409, error: 'someone <else> changed it' }
    await bot.write('archive dune', [['georgie_archive_book', { find: 'dune' }]])
    expect((await bot.tap('change')).text).toContain('georgie said no: someone &lt;else&gt; changed it')
  })

  it('belongs to who asked for it', async () => {
    bot.settings({ PEOPLE: JSON.stringify([
      { telegram: ME, name: 'leandro', tokens: { georgie: 'pmt_g' } }, { telegram: 222, name: 'maria', tokens: { georgie: 'pmt_m' } },
    ]) })
    const shown = await bot.write('add persuasion', [add])
    await bot.tap('add', shown, 222)
    expect(bot.written()).toEqual([])
  })

  it('is forgotten after a week', async () => {
    const shown = await bot.write('add persuasion', [add])
    bot.later(8)
    await bot.write('/help')
    await bot.write('list', [['cibetti_read_groceries', {}]])
    expect((await bot.tap('add', shown)).text).toContain('too old')
  })

  it('is corrected by a reply', async () => {
    const shown = await bot.write({ caption: 'add this', photo: [{ file_id: 'p' }] }, [])
    expect(shown.text).toContain('too large')
    bot.files.p = new Uint8Array([1, 2, 3])
    const first = await bot.write({ caption: 'add this', photo: [{ file_id: 'p' }] }, [add])
    const second = await bot.write({ text: 'it’s in english', reply_to_message: { message_id: first.message } }, [['georgie_add_book', { ...add[1], language: ['English'] }]])
    expect(JSON.stringify(bot.model.asked.at(-1).contents)).toContain('Earlier you called georgie_add_book')
    expect(bot.sent.at(-2)!.text).toContain('corrected')
    expect(second.text).toMatch(/English[\s\S]*your photo/)
    expect((await bot.tap('add', first)).text).toContain('already answered')
    await bot.tap('add', second)
    expect(bot.written().map(({ path }) => path)).toEqual(['/books', '/books/NEW-1/cover'])
  })

  it('takes several at once, each with its own tap', async () => {
    await bot.write('buy milk, and archive dune', [['cibetti_add_groceries', { items: [{ item: 'latte' }] }], ['georgie_archive_book', { find: 'dune' }]])
    expect(await bot.kept()).toHaveLength(2)
  })
})

describe('changing one value', () => {
  const pizza = ['linkulino_add_expense', { amount: 18.5, description: 'pizza', category: 'Cibo' }] as [string, object]
  const labels = () => bot.last().buttons.map(({ text }) => text)
  const answer = (text: string, calls: [string, object][] = []) => bot.write({ text, reply_to_message: { message_id: bot.last().message } }, calls)

  it('goes through buttons, in the same message, without the model', async () => {
    const shown = await bot.write('pizza 18.5', [pizza])
    expect(shown.text).toContain('Tap ✏️')
    await bot.tap('value')
    expect(labels()).toEqual(['amount', 'date', 'split', 'paid by', 'category', 'trip', 'what', 'notes', '‹ back'])
    await bot.tap('date')
    expect(labels().slice(0, 3)).toEqual(['Sat 26 Dec', 'Fri 25 Dec', 'Thu 24 Dec'])
    await bot.tap('24 Dec')
    await bot.tap('value')
    await bot.tap('split')
    expect(labels()).toEqual(['50 / 50', 'all maria', 'all leandro', '⌨️ write it', '‹ back'])
    expect((await bot.tap('all maria')).text).toMatch(/24 Dec 2026[\s\S]*maria 100% · leandro 0%/)
    expect(new Set(bot.sent.map(({ message }) => message)).size).toBe(1)
    expect(bot.model.asked).toHaveLength(1)
    expect(bot.written()).toEqual([])
    await bot.tap('add')
    expect(bot.written()[0]!.body).toMatchObject({ amount: 18.5, date: '2026-12-24', splitA: 100, splitB: 0, category: 'Cibo' })
    expect(await bot.kept()).toEqual([])
  })

  it('takes a written value, and shows the proposal again below', async () => {
    const shown = await bot.write('pizza 18.5', [pizza])
    await bot.tap('value')
    await bot.tap('amount')
    expect(bot.last()).toMatchObject({ text: 'New value for “amount”?', reply: true })
    expect((await answer('21,40 €')).text).toContain('€21.40')
    await bot.tap('value')
    await bot.tap('split')
    await bot.tap('write')
    expect(bot.last().text).toContain('maria’s, in percent')
    expect((await answer('70')).text).toContain('maria 70% · leandro 30%')
    expect(bot.model.asked).toHaveLength(1)
    expect((await bot.tap('add', shown)).text).toContain('already answered')
    await bot.tap('add', bot.sent.filter(({ text }) => text.includes('70%')).at(-1))
    expect(bot.written()).toHaveLength(1)
    expect(bot.written()[0]!.body).toMatchObject({ amount: 21.4, splitA: 70, splitB: 30 })
  })

  it('has the model read a value written another way, and takes nothing else from it', async () => {
    await bot.write('pizza 18.5', [pizza])
    await bot.tap('value')
    await bot.tap('date')
    await bot.tap('write')
    const { text } = await answer('the sunday before last', [['linkulino_add_expense', { amount: 999, description: 'other', date: '2026-12-13' }]])
    expect(text).toMatch(/pizza[\s\S]*€18\.50[\s\S]*13 Dec 2026/)
  })

  it('keeps the proposal when a value cannot be made out, or makes no sense', async () => {
    const shown = await bot.write('pizza 18.5', [pizza])
    await bot.tap('value')
    await bot.tap('amount')
    const question = bot.last()
    expect((await answer('dunno', [pizza].map(([name]) => [name, {}]))).text).toContain('nothing changed')
    expect((await bot.write({ text: '-3', reply_to_message: { message_id: question.message } })).text).toContain('How much')
    await bot.tap('add', shown)
    expect(bot.written()[0]!.body.amount).toBe(18.5)
    expect((await bot.write({ text: '5', reply_to_message: { message_id: question.message } })).text).toContain('already answered')
    expect(bot.written()).toHaveLength(1)
  })

  it('goes back without changing anything, and belongs to who asked for it', async () => {
    const shown = await bot.write('pizza 18.5', [pizza])
    await bot.tap('value')
    await bot.tap('category')
    expect(labels()).toEqual(['Cibo', 'Trasporti', '‹ back'])
    await bot.tap('back')
    const back = await bot.tap('back')
    expect([back.text, labels()]).toEqual([shown.text, shown.buttons.map(({ text }) => text)])
  })

  it('works on a change of a saved expense, on the same one', async () => {
    await bot.write('pizza was 20', [['linkulino_change_expense', { find: 'pizza', amount: 20 }]])
    await bot.tap('€18.50')
    await bot.tap('value')
    await bot.tap('trip')
    await bot.tap('København')
    await bot.tap('change')
    expect(bot.written()).toMatchObject([{ path: '/expenses/e1', body: { rev: 4, amount: 20, trip: 'kbh' } }])
  })
})

describe('photos, voice notes and questions', () => {
  it('hands the model a photo and a voice note', async () => {
    bot.files = Object.assign(bot.files, { big: new Uint8Array([0xff, 0xd8]), v: new Uint8Array([7]) })
    await bot.write({ photo: [{ file_id: 'small' }, { file_id: 'big' }] }, [['linkulino_add_expense', { amount: 12.4, description: 'Conad', date: '2026-12-24', category: 'Cibo' }]])
    expect(bot.model.asked[0].contents[0].parts.at(-1)).toEqual({ inlineData: { mimeType: 'image/jpeg', data: '/9g=' } })
    expect(bot.last().text).toMatch(/Conad[\s\S]*€12\.40[\s\S]*24 Dec 2026/)
    await bot.write({ voice: { file_id: 'v', mime_type: 'audio/ogg' } }, [['cibetti_read_groceries', {}]])
    expect(bot.model.asked[1].contents[0].parts.at(-1).inlineData.mimeType).toBe('audio/ogg')
  })

  it('sends the photo again when it had to ask about it', async () => {
    bot.files.p = new Uint8Array([1])
    const question = await bot.write({ photo: [{ file_id: 'p' }] }, [['ask', { question: 'what is it?' }]])
    expect(question).toMatchObject({ text: 'what is it?', reply: true })
    await bot.write({ text: 'a book', reply_to_message: { message_id: question.message } }, [['georgie_add_book', { title: 'Emma' }]])
    expect(bot.model.asked.at(-1).contents[0].parts.some((part: object) => 'inlineData' in part)).toBe(true)
    await bot.tap('add')
    expect(bot.written().at(-1)!.path).toBe('/books/NEW-1/cover')
  })

  it('reads the largest size of a photo, and saves a lighter one as the cover', async () => {
    Object.assign(bot.files, { x: new Uint8Array([1]), y: new Uint8Array([2]) })
    await bot.write({ photo: [{ file_id: 's', width: 90, height: 60 }, { file_id: 'x', width: 800, height: 600 }, { file_id: 'y', width: 1280, height: 960 }] }, [['georgie_add_book', { title: 'Emma' }]])
    expect(bot.model.asked[0].contents[0].parts.at(-1).inlineData.data).toBe('Ag==')
    await bot.tap('add')
    expect(bot.written().at(-1)!.body).toEqual({ image: 'AQ==', contentType: 'image/jpeg' })
  })

  it('says when the cover could not be saved, once the book is', async () => {
    bot.files.p = new Uint8Array([1])
    bot.apps['georgie POST /books/NEW-1/cover'] = { status: 502, error: 'no' }
    await bot.write({ photo: [{ file_id: 'p' }] }, [['georgie_add_book', { title: 'Emma' }]])
    expect((await bot.tap('add')).text).toMatch(/^✅[\s\S]*cover\. \(no\)/)
  })
})

describe('georgie', () => {
  it('finds books', async () => {
    const { text } = await bot.write('do we have dune?', [['georgie_find_books', { find: 'dune' }]])
    expect(text).toContain('<b>Dune</b> — Frank Herbert (1965) · available')
    expect(text).toContain('on loan to Ada, 2 Nov 2026')
    expect((await bot.write('emma?', [['georgie_find_books', { find: 'emma' }]])).text).toContain('archived')
    expect((await bot.write('x?', [['georgie_find_books', { find: 'xyz' }]])).text).toContain('nothing')
  })

  it('lends and takes back', async () => {
    await bot.write('lent dune to bea', [['georgie_lend_book', { find: 'dune', borrower: 'Bea' }]])
    await bot.tap('change')
    expect(bot.written()[0]).toMatchObject({ method: 'PATCH', path: '/books/DUN-1', body: { rev: 3, borrowed: true, borrowerName: 'Bea', loanDate: '2026-12-26' } })
    await bot.write('ada gave it back', [['georgie_return_book', { find: 'dune messiah' }]])
    await bot.tap('change')
    expect(bot.written()[1]!.body).toEqual({ rev: 1, borrowed: false, borrowerName: null, loanDate: null })
    expect((await bot.write('dune is back', [['georgie_return_book', { find: 'dune' }]])).text).toContain('isn’t on loan')
  })

  it('notes a book already there, and leaves out an isbn that does not add up', async () => {
    const { text } = await bot.write('add dune', [['georgie_add_book', { title: 'DUNE', author: 'Frank Herbert', isbn: '9788804668230' }]])
    expect(text).toContain('already have Dune')
    expect(text).not.toContain('978')
  })
})

describe('linkulino', () => {
  it('adds an expense, split in half, and on a trip made alone all to who made it', async () => {
    await bot.write('pizza 18.5', [['linkulino_add_expense', { amount: 18.5, description: 'pizza', category: 'cibo' }]])
    await bot.tap('add')
    expect(bot.written()[0]!.body).toEqual({ date: '2026-12-26', description: 'pizza', category: 'Cibo', payer: 'leandro', amount: 18.5, splitA: 50, splitB: 50, notes: null, trip: null })
    const { text } = await bot.write('train', [['linkulino_add_expense', { amount: 30, description: 'train', trip: 'Kobenhavn' }], ['linkulino_add_expense', { amount: 30, description: 'train', trip: 'København' }]])
    expect(text).toContain('maria 0% · leandro 100%')
    await bot.tap('add')
    expect(bot.written()[1]!.body).toMatchObject({ trip: 'kbh', splitA: 0, splitB: 100 })
  })

  it('has the right one tapped among several, and keeps the choice through a correction', async () => {
    const choice = await bot.write('pizza was 20', [['linkulino_change_expense', { find: 'pizza', amount: 20 }]])
    expect(choice.buttons.map(({ text }) => text)).toEqual(['24 Dec 2026 · pizza · €22.00', '20 Dec 2026 · pizza · €18.50', '✖️ drop'])
    const shown = await bot.tap('€18.50')
    expect(shown.text).toContain('€18.50 → €20.00')
    await bot.write({ text: '21', reply_to_message: { message_id: shown.message } }, [['linkulino_change_expense', { find: 'pizza', amount: 21 }]])
    await bot.tap('change')
    expect(bot.written()).toMatchObject([{ method: 'PATCH', path: '/expenses/e1', body: { rev: 4, amount: 21 } }])
  })

  it('removes one, and takes one already gone as removed', async () => {
    bot.apps['linkulino DELETE /expenses/e1?rev=4'] = { status: 404, error: 'gone' }
    await bot.write('remove the pizza of the 20th', [['linkulino_remove_expense', { find: 'pizza', findDate: '2026-12-20' }]])
    expect((await bot.tap('remove')).text).toContain('done')
  })

  it('offers the latest when nothing says which', async () => {
    expect((await bot.write('remove the last one', [['linkulino_remove_expense', {}]])).buttons[0]!.text).toContain('€22.00')
  })
})

describe('flax', () => {
  const posting = { found: true, title: 'Data Analyst', company: '', location: 'Turin', workMode: 'Hybrid', employmentType: 'Full-time', description: 'We are Cobalt…' }

  it('drafts an application from a link', async () => {
    bot.apps['flax POST /postings'] = { postings: [posting] }
    bot.model.text = JSON.stringify({ company: 'Cobalt', role: 'ignored', language: 'en', tags: ['SQL', 'data'] })
    await bot.write('draft https://jobs.example/da.', [['flax_draft_application', {}]])
    await bot.tap('value')
    await bot.tap('work mode')
    await bot.tap('Remote')
    await bot.tap('add')
    // the page is read once, whatever is changed afterwards
    expect(bot.written().map(({ path }) => path)).toEqual(['/postings', '/tracker'])
    expect(bot.written()[0]!.body).toEqual({ urls: ['https://jobs.example/da'] })
    expect(bot.written()[1]!.body).toEqual({
      status: 'Draft', company: 'Cobalt', role: 'Data Analyst', urlPrimary: 'https://jobs.example/da', location: 'Turin', workMode: 'Remote', contractType: 'Full-time', language: 'en', tags: ['sql', 'data'],
    })
  })

  it('asks for what an unreadable page does not say, and still has the link afterwards', async () => {
    bot.apps['flax POST /postings'] = { postings: [{ found: false, error: 'HTTP 403', title: '', company: '', location: '', workMode: '', employmentType: '', description: '' }] }
    const question = await bot.write('https://jobs.example/pm', [['flax_draft_application', { link: 'https://jobs.example/pm' }]])
    expect(question.reply).toBe(true)
    const { text } = await bot.write({ text: 'pm at northwind', reply_to_message: { message_id: question.message } }, [['flax_draft_application', { company: 'Northwind', role: 'PM' }]])
    expect(text).toMatch(/https:\/\/jobs\.example\/pm[\s\S]*already one for this link: Northwind/)
  })

  it('changes a status, with the day it was sent', async () => {
    await bot.write('applied to northwind', [['flax_change_status', { find: 'northwind', status: 'Applied' }]])
    await bot.tap('change')
    expect(bot.written()[0]!.body).toEqual({ rev: 2, status: 'Applied', appliedAt: '2026-12-26' })
  })
})

describe('cibetti', () => {
  it('reads the list', async () => {
    expect((await bot.write('list?', [['cibetti_read_groceries', {}]])).text).toBe('🦉 <b>cibetti</b>\n\n• latte (1 l)\n• uova (6)\n\n<i>1 ticked off</i>')
  })

  it('adds what the catalog knows under its id, and guesses at nothing', async () => {
    await bot.write('milk, 2 kg flour, pepper', [['cibetti_add_groceries', { items: [{ item: 'Latte' }, { item: 'farina', amount: 2, unit: 'kg' }, { item: 'pepper', amount: 3 }] }]])
    await bot.tap('add')
    expect(bot.written()[0]!.body.lines).toEqual([
      { item: 'Latte', ingredientId: 'milk', qty: { amount: null, unit: 'qb' } },
      { item: 'farina', ingredientId: null, qty: { amount: 2, unit: 'kg' } },
      { item: 'pepper', ingredientId: null, qty: { amount: 3, unit: 'pcs' } },
    ])
  })

  it('removes several, and names what is not there', async () => {
    expect((await bot.write('got milk, eggs, tea', [['cibetti_remove_groceries', { items: ['latte', 'uova', 'tè'] }]])).text).toContain('not on the list: tè')
    await bot.tap('remove')
    expect(bot.written().map(({ path }) => path)).toEqual(['/grocery/g1?rev=1', '/grocery/g2?rev=2'])
  })

  it('saves a recipe, asking for the servings nobody gave', async () => {
    const recipe = { title: 'Pesto', servings: null, course: 'condimenti', ingredients: [{ item: 'basilico' }], steps: [{ text: 'pesta' }] }
    bot.apps['cibetti POST /import/draft'] = { recipe }
    const question = await bot.write('Pesto: basilico…', [['cibetti_add_recipe', {}]])
    expect(question.text).toContain('How many servings')
    await bot.write({ text: '4', reply_to_message: { message_id: question.message } }, [['cibetti_add_recipe', { servings: 4 }]])
    await bot.tap('value')
    await bot.tap('title')
    await bot.write({ text: 'Pesto di Ada', reply_to_message: { message_id: bot.last().message } })
    await bot.tap('add')
    // the recipe is read once, whatever is changed afterwards
    expect(bot.written().map(({ path }) => path)).toEqual(['/import/draft', '/cookbook'])
    expect(bot.written().at(-1)).toMatchObject({ path: '/cookbook', body: { recipe: { title: 'Pesto di Ada', servings: 4 } } })
  })

  it('asks for the text when the page cannot be read, and passes on any other trouble', async () => {
    bot.apps['cibetti POST /import/draft'] = { status: 502, error: 'page unreadable: the site answered HTTP 403' }
    expect((await bot.write('https://r.example/x', [['cibetti_add_recipe', {}]])).text).toContain('pasting the text')
    bot.apps['cibetti POST /import/draft'] = { status: 503, error: 'the AI model is busy' }
    expect((await bot.write('https://r.example/x', [['cibetti_add_recipe', {}]])).text).toContain('cibetti said no: the AI model is busy')
  })
})

describe('the worker', () => {
  const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext
  const deliver = (secret: string, body: string) =>
    worker.fetch(new Request('https://bot.example/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body }), bot.env, context)

  it('takes only what telegram sends', async () => {
    expect((await deliver('wrong', '{}')).status).toBe(403)
    expect((await deliver('', '{}')).status).toBe(403)
    const secret = await webhookSecret(bot.env.TELEGRAM_TOKEN!)
    expect((await deliver(secret, 'not json')).status).toBe(400)
    expect((await deliver(secret, JSON.stringify({ update_id: 5 }))).status).toBe(200)
    expect((await worker.fetch(new Request('https://bot.example/health'), bot.env, context)).status).toBe(200)
    expect((await worker.fetch(new Request('https://bot.example/other'), bot.env, context)).status).toBe(404)
  })
})
