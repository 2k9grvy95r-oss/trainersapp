/* What the board does with the shop, the ladder, tournaments, camps and surveys. See ClubParts.php. */
window.ttcClub = (k) => {
	'use strict'
	const { h, api, btn, run, say, ask, editor, child, table, show, by, today, go, sub, choose, download, euro, cents, base, money, fieldOf } = k
	const tour = window.ttcTour(h), DAY = (d) => show({ type: 'date' }, d), post = (path, body = {}) => api('POST', 'club/' + path, body)
	const kids = (p, name) => p.children[name]?.records || []
	const card = (title, button, ...rest) => h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, title), button), ...rest)
	const back = (part, text) => h('p', { class: 'ttc-back' }, h('a', { href: '#' + part }, '← ' + text))
	const head = (title, under, ...buttons) => h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, title), under && h('p', { class: 'ttc-muted' }, under)), h('div', { class: 'ttc-row' }, buttons))
	const facts = (rows) => h('dl', { class: 'ttc-facts' }, rows.filter((r) => r && r[1]).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', { class: 'ttc-text' }, b))))
	const tag = (cls, text) => h('span', { class: 'ttc-tag ' + cls }, text)
	const small = (t) => h('span', { class: 'ttc-under ttc-muted ttc-small' }, t)
	const hint = (t) => h('p', { class: 'ttc-muted ttc-small', style: 'margin-bottom:10px' }, t)
	const fold = (title, ...rest) => h('details', { style: 'margin-top:12px' }, h('summary', {}, title), rest)
	const nameOf = (p, id) => { const n = p.names?.[id]; return n ? `${n.first} ${n.last}` : 'Vroeger lid' }
	const people = (p) => Object.keys(p.names || {}).filter((id) => p.names[id].active).sort(by((id) => p.names[id].last, (id) => p.names[id].first)).map((id) => [id, `${p.names[id].last} ${p.names[id].first}`])
	const wipe = (title, text, f) => ask(title, h('p', {}, text), [['Ja, doe maar', f, 'error']])
	/** The form of a part, with the categories of the journal for who may see them. */
	const form = async (p, r, refresh, opt = {}) => { const m = fieldOf(p, 'category') ? await money() : null; editor(p, r, refresh, { ...opt, refs: m?.cats.length ? { category: m.cats } : {} }) }
	const pickPlayers = (p, title, off, text, done) => {
		const boxes = people(p).filter(([id]) => !off.includes(id)).map(([id, name]) => [id, h('input', { type: 'checkbox' }), name])
		const find = h('input', { type: 'search', placeholder: 'Zoeken', 'aria-label': 'Zoeken', oninput: () => { for (const [, b, name] of boxes) b.parentElement.hidden = !name.toLowerCase().includes(find.value.toLowerCase()) } })
		ask(title, boxes.length ? [find, h('div', { class: 'ttc-ticks' }, boxes.map(([, b, name]) => h('label', { class: 'inline' }, b, name)))] : h('p', {}, 'Iedereen staat er al bij.'), [boxes.length > 0 && [text, async () => { const ids = boxes.filter(([, b]) => b.checked).map(([id]) => id); if (!ids.length) throw new Error('Kies minstens één speler.'); await done(ids) }, 'primary']])
	}
	/** Paid or not, with the booking for who does the bookkeeping. path gets {paid, values}. */
	const pay = async (r, path, category, refresh) => {
		const m = await money(), books = m.write && m.accounts.length > 0, account = choose(books ? m.accounts : [], books ? 'bank' : ''), cat = choose(m.cats, category), day = h('input', { type: 'date', value: today(), max: today() })
		ask(`${r.data.name}: ${euro(r.data.total_cents)}`, [facts([['Mededeling', r.data.reference]]), h('div', { class: 'ttc-grid' }, h('label', {}, 'Betaald op', day), books && [h('label', {}, 'Rekening', account), h('label', {}, 'Categorie', cat)]),
			hint(books ? 'De inkomst komt in het dagboek. Staat ze daar al? Kies dan “–” als rekening. Een overschrijving met de mededeling herkent Club zelf bij het inlezen van het afschrift.' : 'Dit komt niet in het dagboek. Dat kan alleen wie aan de boekhouding mag.')], [['Betaald', async () => { await post(path, { paid: true, values: { account: account.value, category: cat.value, day: day.value } }); await refresh() }, 'primary']])
	}
	const paidTag = (d) => d.paid_on ? tag('ok', 'Betaald') : d.total_cents ? tag('wait', 'Te betalen') : tag('ok', 'Gratis')

	// --- shop ----------------------------------------------------------------------------------
	const AXES = { wear: [['size', 'Maten', 'S, M, L, XL'], ['color', 'Kleuren', 'Blauw, Wit']], rubber: [['thickness', 'Diktes in mm', '1,8; 2,0; 2,1; MAX'], ['color', 'Kleuren', 'Rood, Zwart']], gear: [['other', 'Keuzes', 'Recht, Hol, Anatomisch']] }
	const ALL = ['size', 'thickness', 'color', 'other']
	const label = (s) => ALL.map((a) => a === 'thickness' && /^\d+([.,]\d+)?$/.test(s.data[a]) ? s.data[a] + ' mm' : s.data[a]).filter(Boolean).join(', ') || 'Zonder keuze'
	const words = (t) => [...new Set(t.split(/[;\n]|,(?!\d)/).map((x) => x.trim()).filter(Boolean))]
	const stockOf = (p, id) => kids(p, 'shop_stock').filter((s) => s.data.item === id).sort((a, b) => a.data.sort - b.data.sort)
	const linesOf = (o) => { try { return JSON.parse(o.data.lines) } catch { return [] } }
	const lineText = (l) => `${l.n} × ${l.name}${l.label ? `, ${l.label}` : ''}${l.answer ? ` (${l.answer})` : ''}`
	const stockTag = (n, low) => tag(n < 0 ? 'bad' : n === 0 || (low !== null && low !== undefined && n <= low) ? 'wait' : 'ok', String(n))
	const picture = (r, cls = 'cl-photo') => r.data.photo ? h('img', { class: cls, src: `${base}/api/club/shop/item/${r.id}/photo?v=${encodeURIComponent(r.data.photo.slice(-12))}`, alt: '', loading: 'lazy' }) : null
	const shrink = async (f) => {
		const url = URL.createObjectURL(f), img = new Image()
		try {
			await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('Deze foto kan niet gelezen worden.')); img.src = url })
			const s = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s))
			const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height)
			return c.toDataURL('image/jpeg', 0.85).split(',')[1]
		} finally { URL.revokeObjectURL(url) }
	}
	const combine = (r, refresh) => {
		const rows = AXES[r.data.kind].map(([axis, title, eg]) => [axis, h('textarea', { rows: 2, placeholder: 'Bijvoorbeeld: ' + eg, 'aria-label': title }), axis === 'other' && r.data.option_label ? r.data.option_label : title])
		const fast = (text, value) => { const i = rows.find((x) => x[0] === 'size')?.[1]; return i && btn(text, async () => { i.value = words(i.value + '; ' + value).join('; ') }) }
		ask('Keuzes toevoegen', [h('p', {}, 'Typ de keuzes met een puntkomma of een komma ertussen. Club maakt elke combinatie, elk met een eigen voorraad. Wat er al staat, blijft zoals het is.'), rows.map(([, i, t]) => h('label', {}, t, i)), r.data.kind === 'wear' && h('div', { class: 'ttc-row' }, fast('XS tot XXL', 'XS; S; M; L; XL; XXL'), fast('Kindermaten', '116; 128; 140; 152; 164')), hint('Is er niets te kiezen? Laat alles leeg.')],
			[['Toevoegen', async () => { const { new: n } = await post(`shop/item/${r.id}/combine`, { lists: Object.fromEntries(rows.map(([a, i]) => [a, words(i.value)])) }); await refresh(); say(n === 1 ? '1 keuze toegevoegd.' : `${n} keuzes toegevoegd.`) }, 'primary']])
	}
	const count = (r, list, refresh) => {
		const rows = list.map((s) => [s, h('input', { type: 'number', min: 0, value: String(s.data.stock), 'aria-label': `Voorraad ${label(s)}` })])
		ask('Voorraad tellen', [h('p', {}, 'Vul in hoeveel er echt liggen. Alleen wat je wijzigt, wordt bewaard.'), h('div', { class: 'cl-count' }, rows.map(([s, i]) => h('label', {}, label(s), i)))], [['Bewaren', async () => {
			for (const [s, i] of rows) if (i.value.trim() !== '' && Number(i.value) !== s.data.stock) await post('shop/stock/' + s.id, { count: Number(i.value), why: 'Geteld' })
			await refresh()
		}, 'primary']])
	}
	const oneStock = (p, r, s, refresh) => {
		const P = child(p, 'shop_stock'), n = h('input', { type: 'number', value: '', placeholder: '0' }), why = h('input', { maxlength: 200, placeholder: 'Bijvoorbeeld: levering' }), moves = kids(p, 'shop_move').filter((x) => x.data.stock === s.id).sort((a, b) => b.changed_at - a.changed_at)
		ask(`${r.data.name}: ${label(s)}`, [facts([['Voorraad', stockTag(s.data.stock, r.data.low)], ['Prijs', euro(s.data.price_cents ?? r.data.price_cents)], ['Te koop', show({ type: 'bool' }, s.data.active !== false)]]),
			P.write && h('div', { class: 'ttc-grid' }, h('label', {}, 'Erbij (of eraf met een min)', n), h('label', {}, 'Waarom', why)), moves.length > 0 && [h('h4', {}, 'Laatste bewegingen'), h('ul', { class: 'cl-moves' }, moves.slice(0, 12).map((x) => h('li', {}, h('span', {}, `${DAY(x.data.day)}: ${x.data.why}`, small(x.changed_by)), h('strong', {}, (x.data.change > 0 ? '+' : '') + x.data.change))))]],
		P.write ? [['Voorraad aanpassen', async () => { const v = Number(n.value); if (!Number.isInteger(v) || !v) throw new Error('Vul in hoeveel erbij komt of eraf gaat.'); await post('shop/stock/' + s.id, { change: v, why: why.value }); await refresh() }, 'primary'],
			['Keuze wijzigen', async () => { editor(P, s, refresh, { title: label(s), hide: ALL.filter((a) => !AXES[r.data.kind].some((x) => x[0] === a) && !s.data[a]) }) }]] : [])
	}
	const orderOne = (p, o, refresh) => {
		const P = child(p, 'shop_order'), d = o.data, status = (s) => async () => { await post(`shop/order/${o.id}/status`, { status: s }); await refresh() }, cat = p.records.find((i) => i.id === linesOf(o)[0]?.item)?.data.category
		ask(`Bestelling van ${d.name}`, [facts([['Bestelling', linesOf(o).map(lineText).join('\n')], ['Totaal', euro(d.total_cents)], ['Besteld op', DAY(d.day)], ['Status', show(fieldOf(P, 'status'), d.status)], ['Betaling', d.paid_on ? `Betaald op ${DAY(d.paid_on)}` : d.status === 'cancelled' ? '' : 'Te betalen'], ['Mededeling', d.reference], ['Opmerking', d.note]]),
			d.status === 'open' && P.write && hint('Met “Ligt klaar” krijgt het lid een melding dat het kan afhalen.')],
		!P.write ? [] : [d.status === 'open' && ['Ligt klaar', status('ready'), 'primary'], d.status === 'ready' && ['Afgehaald', status('done'), 'primary'], d.status === 'done' && ['Toch niet afgehaald', status('ready')],
			d.status !== 'cancelled' && d.total_cents > 0 && (d.paid_on ? ['Toch niet betaald', async () => { await post(`shop/order/${o.id}/pay`, { paid: false }); await refresh() }] : ['Betaald', async () => { await pay(o, `shop/order/${o.id}/pay`, cat, refresh) }]),
			['open', 'ready'].includes(d.status) && !d.paid_on && ['Annuleren', status('cancelled'), 'error'], (d.status === 'cancelled' || (d.status === 'done' && !d.paid_on)) && ['Wissen', async () => { await api('POST', `part/shop_order/record/${o.id}/delete`); await refresh() }, 'error']])
	}
	const newOrder = (p, refresh) => {
		const all = p.records.slice().sort(by((i) => i.data.name)).flatMap((i) => stockOf(p, i.id).map((s) => [s, i])), name = h('input', { list: 'cl-names', maxlength: 200 }), note = h('input', { maxlength: 300 }), box = h('div', { class: 'cl-lines' }), key = crypto.randomUUID?.() || window.ttcOrder(h).key()
		const add = () => { const pick = h('select', { 'aria-label': 'Artikel' }, h('option', { value: '' }, 'Kies een artikel'), all.map(([s, i]) => h('option', { value: s.id }, `${i.data.name}: ${label(s)} (${s.data.stock})`))), n = h('input', { type: 'number', min: 1, max: 50, value: '1', 'aria-label': 'Aantal' }), answer = h('input', { maxlength: 120, placeholder: 'Vraag bij het artikel', 'aria-label': 'Antwoord op de vraag bij het artikel', hidden: true })
			pick.addEventListener('change', () => { const i = all.find(([s]) => s.id === pick.value)?.[1]; answer.hidden = !i?.data.ask; answer.placeholder = i?.data.ask || '' })
			box.append(h('div', { class: 'cl-line' }, pick, n, answer)) }
		add()
		ask('Bestelling ingeven', [h('label', {}, 'Voor wie?', name, h('datalist', { id: 'cl-names' }, people(p).map(([id]) => h('option', { value: nameOf(p, id) })))), box, h('div', { class: 'ttc-row' }, btn('Nog een artikel', async () => add())), h('label', {}, 'Opmerking', note), hint('De voorraad gaat meteen omlaag, ook als er te weinig is. Dan staat ze onder nul en moet je bijbestellen.')], [['Bewaren', async () => {
			const lines = [...box.children].map((x) => ({ v: x.children[0].value, n: Number(x.children[1].value), answer: x.children[2].value })).filter((x) => x.v)
			await post('shop/order', { name: name.value, order: { key, note: note.value, lines } }); await refresh()
		}, 'primary']])
	}
	const shopPage = (p, refresh, notes) => {
		const P = child(p, 'shop_order'), orders = kids(p, 'shop_order').slice().sort((a, b) => b.data.day.localeCompare(a.data.day) || b.changed_at - a.changed_at), todo = orders.filter((o) => ['open', 'ready'].includes(o.data.status) || (o.data.status === 'done' && !o.data.paid_on && o.data.total_cents)), done = orders.filter((o) => !todo.includes(o))
		const columns = [['Naam', (o) => [o.data.name, small(linesOf(o).map(lineText).join(' · '))]], ['Besteld op', (o) => DAY(o.data.day), 'opt'], ['Status', (o) => tag({ open: 'wait', ready: 'ok', cancelled: 'bad' }[o.data.status] || '', show(fieldOf(P, 'status'), o.data.status))], ['Betaling', (o) => o.data.status === 'cancelled' ? '–' : paidTag(o.data)], ['Bedrag', (o) => euro(o.data.total_cents), 'num']]
		const itemOf = new Map(p.records.map((i) => [i.id, i])), need = kids(p, 'shop_stock').filter((s) => itemOf.has(s.data.item)).filter((s) => { const low = itemOf.get(s.data.item).data.low; return s.data.stock < 0 || (low !== null && s.data.stock <= low && s.data.active !== false && itemOf.get(s.data.item).data.active) }).sort(by((s) => itemOf.get(s.data.item).data.name, (s) => String(s.data.sort).padStart(6, '0')))
		const total = (i) => stockOf(p, i.id).reduce((t, s) => t + s.data.stock, 0)
		return [head('Shop', 'Kledij, rubbers en ander materiaal voor je leden', p.write && p.records.length > 0 && btn('Bestelling ingeven', async () => newOrder(p, refresh)), p.write && btn('Artikel toevoegen', async () => form(p, null, refresh, { title: 'Nieuw artikel', saved: async (id) => { go(`shop_item/${id}`); await refresh() } }), 'primary')), ...notes,
			!p.records.length && h('p', { class: 'ttc-note' }, 'Voeg je eerste artikel toe. Daarna geef je de maten, diktes of kleuren in, en hoeveel er liggen. Leden bestellen in hun ledenpagina, bij Club.'),
			(orders.length > 0 || p.records.length > 0) && card(todo.length ? `Bestellingen: nog te doen (${todo.length})` : 'Bestellingen', orders.length > 0 && btn('Lijst voor Excel', async () => download('shop-bestellingen.csv', [['Naam', 'Artikel', 'Keuze', 'Antwoord', 'Aantal', 'Bedrag', 'Besteld op', 'Status', 'Betaald op', 'Mededeling', 'Opmerking'], ...orders.flatMap((o) => linesOf(o).map((l) => [o.data.name, l.name, l.label, l.answer || '', String(l.n), l.n * l.cents, o.data.day, show(fieldOf(P, 'status'), o.data.status), o.data.paid_on || '', o.data.reference, o.data.note || '']))])),
				todo.length ? table(P, todo, columns, (o) => orderOne(p, o, refresh), '') : h('p', { class: 'ttc-muted' }, 'Er zijn geen open bestellingen.'), done.length > 0 && fold(`Afgehandeld (${done.length})`, table(P, done, columns, (o) => orderOne(p, o, refresh), ''))),
			need.length > 0 && card(`Bij te bestellen (${need.length})`, null, table(child(p, 'shop_stock'), need, [['Artikel', (s) => [itemOf.get(s.data.item).data.name, small(label(s))]], ['Voorraad', (s) => stockTag(s.data.stock, itemOf.get(s.data.item).data.low), 'num']], (s) => oneStock(p, itemOf.get(s.data.item), s, refresh), ''), hint('Onder nul betekent dat leden dit al besteld hebben.')),
			p.records.length > 0 && card('Artikelen', null, table(p, p.records.slice().sort(by((i) => (i.data.active ? 0 : 1), (i) => String(i.data.sort ?? 0).padStart(5, '0'), (i) => i.data.name)), [['Artikel', (i) => h('span', { class: 'cl-item' }, picture(i, 'cl-thumb'), h('span', {}, i.data.name, small(show(fieldOf(p, 'kind'), i.data.kind))))], ['Prijs', (i) => euro(i.data.price_cents), 'num'], ['Voorraad', (i) => stockOf(p, i.id).length ? String(total(i)) : '–', 'num'], ['Voor leden', (i) => !i.data.active ? tag('', 'Niet te koop') : stockOf(p, i.id).length ? tag('ok', 'Te koop') : tag('wait', 'Nog keuzes ingeven'), 'opt']], (i) => go(`shop_item/${i.id}`), ''))]
	}
	const itemPage = (p, r, refresh) => {
		const list = stockOf(p, r.id), file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Foto' }), photo = btn(r.data.photo ? 'Andere foto' : 'Foto toevoegen', async () => file.click())
		file.addEventListener('change', run(photo, async () => { if (file.files[0]) { await post(`shop/item/${r.id}/photo`, { file: await shrink(file.files[0]) }); await refresh() } }))
		return [back('shop_item', 'Shop'), head(r.data.name, `${show(fieldOf(p, 'kind'), r.data.kind)} · ${euro(r.data.price_cents)}${r.data.active ? '' : ' · niet te koop'}`, p.write && [file, photo, r.data.photo && btn('Foto weghalen', async () => { await post(`shop/item/${r.id}/photo`); await refresh() }), btn('Wijzigen', async () => form(p, r, refresh, { deleted: async () => { go('shop_item'); await refresh() } }))]),
			h('div', { class: 'ttc-card cl-about' }, picture(r), facts([['Beschrijving', r.data.details], ['Eigen keuze', r.data.option_label], ['Vraag bij het bestellen', r.data.ask], ['Verwittigen vanaf', r.data.low === null ? '' : String(r.data.low)], ['Als de voorraad op is', r.data.backorder ? 'Leden kunnen toch bestellen' : 'Leden kunnen niet meer bestellen']])),
			card('Voorraad', p.write && h('div', { class: 'ttc-row' }, list.length > 0 && btn('Tellen', async () => count(r, list, refresh)), btn('Keuzes toevoegen', async () => combine(r, refresh), list.length ? '' : 'primary')),
				list.length ? table(child(p, 'shop_stock'), list, [['Keuze', (s) => [label(s), s.data.active === false && small('Niet te koop')]], ['Prijs', (s) => euro(s.data.price_cents ?? r.data.price_cents), 'num'], ['Voorraad', (s) => stockTag(s.data.stock, r.data.low), 'num']], (s) => oneStock(p, r, s, refresh), '')
					: h('p', { class: 'ttc-muted' }, `Geef eerst ${{ wear: 'de maten en kleuren', rubber: 'de diktes en kleuren', gear: 'de keuzes' }[r.data.kind]} in. Pas dan staat dit artikel in de shop.`))]
	}

	// --- ladder --------------------------------------------------------------------------------
	const rowsOf = (p, id) => kids(p, 'ladder_player').filter((x) => x.data.ladder === id).sort((a, b) => a.data.place - b.data.place)
	const ladderPage = (p, l, refresh) => {
		const rows = rowsOf(p, l.id), M = child(p, 'ladder_match'), who = (id) => { const x = rows.find((y) => y.id === id); return x ? nameOf(p, x.data.player) : 'Vroegere speler' }, all = kids(p, 'ladder_match').filter((m) => m.data.ladder === l.id), open = all.filter((m) => !m.data.played_on).sort(by((m) => m.data.until)), done = all.filter((m) => m.data.played_on).sort((a, b) => b.data.played_on.localeCompare(a.data.played_on) || b.changed_at - a.changed_at)
		const move = (n, to) => { const ids = rows.map((x) => x.id); ids.splice(to, 0, ...ids.splice(n, 1)); return post(`ladder/${l.id}/order`, { order: ids }).then(refresh) }
		const names = (m) => `${who(m.data.a)} – ${who(m.data.b)}`
		const opened = (m) => { const s = tour.result(who(m.data.a), who(m.data.b), Number(l.data.best_of)); ask('Uitslag ingeven', [s.el, hint(`Uitgedaagd op ${DAY(m.data.day)}, te spelen voor ${DAY(m.data.until)}.`)], [['Bewaren', async () => { const [sa, sb] = s.value(); await post('ladder/match/' + m.id, { sa, sb }); await refresh() }, 'primary'], ['Uitdaging weghalen', async () => { await api('POST', `part/ladder_match/record/${m.id}/delete`); await refresh() }, 'error']]) }
		return [back('ladder', 'Ladder'), head(l.data.name, `${rows.length} ${rows.length === 1 ? 'speler' : 'spelers'} · tot ${l.data.reach} plaatsen hoger uitdagen · binnen ${l.data.days} dagen spelen`, p.write && btn('Wijzigen', async () => editor(p, l, refresh, { deleted: async () => { go('ladder'); await refresh() } }))),
			h('div', { class: 'ttc-cols' }, card('Stand', p.write && btn('Spelers toevoegen', async () => pickPlayers(p, 'Wie speelt mee?', rows.map((x) => x.data.player), 'Onderaan toevoegen', async (ids) => { await post(`ladder/${l.id}/add`, { players: ids }); await refresh() }), rows.length ? '' : 'primary'),
				rows.length ? h('ol', { class: 'cl-ladder' }, rows.map((x, n) => h('li', {}, h('b', {}, String(n + 1)), h('span', {}, nameOf(p, x.data.player), x.data.paused && small('Doet even niet mee')), p.write && h('div', { class: 'ttc-row' }, n > 0 && (() => { const b = btn('↑', async () => move(n, n - 1)); b.setAttribute('aria-label', `${nameOf(p, x.data.player)} een plaats hoger`); return b })(), n < rows.length - 1 && (() => { const b = btn('↓', async () => move(n, n + 1)); b.setAttribute('aria-label', `${nameOf(p, x.data.player)} een plaats lager`); return b })(),
					(() => { const b = btn('…', async () => ask(nameOf(p, x.data.player), h('p', {}, 'Bij een pauze blijft de plaats behouden, maar niemand kan deze speler uitdagen.'), [[x.data.paused ? 'Doet weer mee' : 'Even niet mee', async () => { await api('POST', 'part/ladder_player/record', { id: x.id, values: { paused: !x.data.paused } }); await refresh() }], ['Van de ladder halen', async () => { await api('POST', `part/ladder_player/record/${x.id}/delete`); await refresh() }, 'error']])); b.setAttribute('aria-label', `Meer over ${nameOf(p, x.data.player)}`); return b })())))) : h('p', { class: 'ttc-muted' }, 'Zet er spelers op, de sterkste eerst. Leden kunnen zich ook zelf opgeven in hun ledenpagina.')),
			h('div', {}, card(open.length ? `Uitdagingen (${open.length})` : 'Uitdagingen', null, table(M, open, [['Wie', names], ['Spelen voor', (m) => m.data.until < today() ? h('span', { class: 'ttc-late' }, DAY(m.data.until)) : DAY(m.data.until)]], (m) => M.write ? opened(m) : null, 'Er staat geen uitdaging open.')),
				done.length > 0 && card('Gespeeld', null, table(M, done.slice(0, 30), [['Wie', (m) => [names(m), small(DAY(m.data.played_on))]], ['Uitslag', (m) => `${m.data.sa}-${m.data.sb}`, 'num']], (m) => ask(names(m), [facts([['Uitslag', `${m.data.sa}-${m.data.sb}`], ['Gespeeld op', DAY(m.data.played_on)], ['Ingegeven door', m.data.by]]), hint('Klopt de uitslag niet? Wis ze en zet de spelers met de pijltjes weer goed.')], M.write ? [['Uitslag wissen', async () => { await api('POST', `part/ladder_match/record/${m.id}/delete`); await refresh() }, 'error']] : []), ''))))]
	}
	const ladders = (p, refresh, notes) => [head('Ladder', 'Leden dagen elkaar uit en klimmen zo', p.write && btn('Ladder toevoegen', async () => editor(p, null, refresh, { title: 'Nieuwe ladder', saved: async (id) => { go('ladder/' + id); await refresh() } }), 'primary')), ...notes, card('Ladders', null, table(p, p.records.slice().sort(by((l) => (l.data.active ? 0 : 1), (l) => l.data.name)), ['name', ['Spelers', (l) => String(rowsOf(p, l.id).length), 'num'], ['Uitdagingen', (l) => String(kids(p, 'ladder_match').filter((m) => m.data.ladder === l.id && !m.data.played_on).length), 'num'], ['Loopt', (l) => show({ type: 'bool' }, l.data.active)]], (l) => go('ladder/' + l.id), 'Maak je eerste ladder.'))]

	// --- tournaments ---------------------------------------------------------------------------
	const tourPage = (p, r, refresh) => {
		const box = h('div'), entries = kids(p, 'tour_entry').filter((e) => e.data.tour === r.id).sort(by((e) => e.data.ranking || 'ZZ', (e) => e.data.name)), E = child(p, 'tour_entry'), stage = r.data.stage
		const step = async (s, n) => { await post(`tour/${r.id}/step`, { step: s, n }); await refresh() }
		const number = (title, text, name, n, min, max, act, f) => { const i = h('input', { type: 'number', min, max, value: String(n) }); ask(title, [h('p', {}, text), h('label', {}, name, i)], [[act, async () => f(Number(i.value)), 'primary']]) }
		const guest = () => { const n = h('input', { maxlength: 200 }), k1 = h('input', { maxlength: 5, placeholder: 'NG' }); ask('Iemand van buiten de club', h('div', { class: 'ttc-grid' }, h('label', {}, 'Naam', n), h('label', {}, 'Klassement', k1)), [['Toevoegen', async () => { await post(`tour/${r.id}/enter`, { name: n.value, ranking: k1.value }); await refresh() }, 'primary']]) }
		const back1 = btn('Een stap terug', async () => wipe('Een stap terug?', { groups: 'De poules en hun uitslagen verdwijnen. Daarna loot je opnieuw.', knockout: 'De eindronde en haar uitslagen verdwijnen. De poules blijven.', done: 'Het tornooi gaat weer open. Alle uitslagen blijven.' }[stage], async () => step('back')))
		const buttons = !p.write ? [] : { signup: [entries.length > 1 && btn('Poules loten', async () => number('Poules loten', `${entries.length} spelers. De sterksten komen in aparte poules. Je kunt opnieuw loten zolang er geen uitslagen zijn.`, 'Spelers per poule (ongeveer)', 4, 2, 12, 'Loten', (n) => step('draw', n)), 'primary')],
			groups: [back1, btn('Afsluiten', async () => step('finish')), btn('Eindronde maken', async () => number('Eindronde maken', 'De besten van elke poule spelen verder, rechtstreeks tegen elkaar.', 'Hoeveel spelers per poule gaan door?', 2, 1, 8, 'Maken', (n) => step('knockout', n)), 'primary')], knockout: [back1, btn('Afsluiten', async () => step('finish'), 'primary')], done: [back1] }[stage]
		if (stage !== 'signup') {
			const draw = (t) => {
				const pick = (m) => p.write && stage !== 'done' && (() => { const s = tour.result(m.a, m.b, t.best_of, m.sa === null ? null : [m.sa, m.sb]); ask('Uitslag', s.el, [['Bewaren', async () => { const [sa, sb] = s.value(); draw(await post('tour/match/' + m.id, { sa, sb })) }, 'primary'], m.sa !== null && ['Uitslag wissen', async () => draw(await post('tour/match/' + m.id)), 'error']]) })
				box.replaceChildren(h('section', { class: 'ttc-card' }, tour.view(t, pick, p.write && stage !== 'done' && ((x) => ask(x.name, h('p', {}, 'Stopt deze speler? Alle wedstrijden die nog te spelen zijn, gaan verloren.'), [['Geeft op', async () => { await post(`tour/entry/${x.id}/out`); await refresh() }, 'error']])))))
			}
			api('GET', 'club/tour/' + r.id).then(draw).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		}
		return [back('club_tour', 'Clubtornooien'), head(r.data.name, [DAY(r.data.day), r.data.start_time, r.data.location, show(fieldOf(p, 'stage'), stage)].filter(Boolean).join(' · '), buttons, p.write && btn('Wijzigen', async () => editor(p, r, refresh, { deleted: async () => { go('club_tour'); await refresh() } }))), box,
			card(`Deelnemers (${entries.length}${r.data.most ? ` van ${r.data.most}` : ''})`, p.write && stage === 'signup' && h('div', { class: 'ttc-row' }, btn('Iemand van buiten', async () => guest()), btn('Leden toevoegen', async () => pickPlayers(p, 'Wie speelt mee?', entries.map((e) => e.data.player), 'Toevoegen', async (ids) => { await post(`tour/${r.id}/enter`, { players: ids }); await refresh() }))),
				stage === 'signup' && hint(r.data.open ? 'Leden schrijven zich in via hun ledenpagina.' : 'Leden kunnen zich niet zelf inschrijven.'), table(E, entries, [['Naam', (e) => e.data.name], ['Klassement', (e) => e.data.ranking || 'NG']], (e) => editor(E, e, refresh, { title: e.data.name }), 'Nog niemand.'))]
	}
	const tours = (p, refresh, notes) => [head('Clubtornooien', 'Poules en een eindronde, met inschrijven door leden', p.write && btn('Tornooi toevoegen', async () => editor(p, null, refresh, { title: 'Nieuw tornooi', saved: async (id) => { go('club_tour/' + id); await refresh() } }), 'primary')), ...notes, card('Tornooien', null, table(p, p.records.slice().sort((a, b) => b.data.day.localeCompare(a.data.day)), ['name', 'day', ['Deelnemers', (r) => String(kids(p, 'tour_entry').filter((e) => e.data.tour === r.id).length), 'num'], 'stage'], (r) => go('club_tour/' + r.id), 'Nog geen tornooien.'), hint('Speel je in meer reeksen? Maak dan voor elke reeks een tornooi.'))]

	// --- camps ---------------------------------------------------------------------------------
	const inOf = (p, id) => kids(p, 'camp_in').filter((x) => x.data.camp === id).sort(by((x) => x.data.since))
	const campPage = (p, r, refresh) => {
		const I = child(p, 'camp_in'), all = inOf(p, r.id), live = all.filter((x) => x.data.status === 'in'), wait = all.filter((x) => x.data.status === 'wait'), out = all.filter((x) => x.data.status === 'out'), due = live.filter((x) => !x.data.paid_on).reduce((t, x) => t + x.data.total_cents, 0)
		const open = (x) => ask(x.data.name, facts([['Status', show(fieldOf(I, 'status'), x.data.status)], [r.data.ask || 'Antwoord', x.data.answer], x.data.status === 'in' && ['Betaling', x.data.paid_on ? `Betaald op ${DAY(x.data.paid_on)}` : `${euro(x.data.total_cents)}, ${x.data.reference}`]]), !I.write ? [] : [x.data.status === 'in' && x.data.total_cents > 0 && (x.data.paid_on ? ['Toch niet betaald', async () => { await post(`camp/in/${x.id}/pay`, { paid: false }); await refresh() }] : ['Betaald', async () => { await pay(x, `camp/in/${x.id}/pay`, r.data.category, refresh) }, 'primary']),
			x.data.status !== 'out' && !x.data.paid_on && ['Uitschrijven', async () => { await post(`camp/in/${x.id}/leave`); await refresh() }, 'error'], x.data.status === 'out' && ['Wissen', async () => { await api('POST', `part/camp_in/record/${x.id}/delete`); await refresh() }, 'error']])
		const other = () => { const n = h('input', { maxlength: 200 }), a = h('input', { maxlength: 300 }); ask('Iemand van buiten de club', [h('label', {}, 'Naam', n), h('label', {}, r.data.ask || 'Opmerking', a)], [['Inschrijven', async () => { await post(`camp/${r.id}/enter`, { name: n.value, answer: a.value }); await refresh() }, 'primary']]) }
		const cols = [['Naam', (x) => [x.data.name, x.data.answer && small(x.data.answer)]], ['Betaling', (x) => x.data.status === 'in' ? paidTag(x.data) : '–']]
		return [back('camp', 'Stages'), head(r.data.name, [`${DAY(r.data.from_on)} tot ${DAY(r.data.until_on)}`, [r.data.start_time, r.data.end_time].filter(Boolean).join('–'), r.data.location, euro(r.data.price_cents)].filter(Boolean).join(' · '), p.write && btn('Wijzigen', async () => form(p, r, refresh, { deleted: async () => { go('camp'); await refresh() } }))), r.data.info && h('p', { class: 'ttc-note ttc-text' }, r.data.info),
			card(`Ingeschreven (${live.length}${r.data.most ? ` van ${r.data.most}` : ''})`, h('div', { class: 'ttc-row' }, live.length > 0 && btn('Lijst voor Excel', async () => download(`stage-${r.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`, [['Naam', r.data.ask || 'Antwoord', 'Status', 'Bedrag', 'Betaald op', 'Mededeling'], ...[...live, ...wait].map((x) => [x.data.name, x.data.answer || '', show(fieldOf(I, 'status'), x.data.status), x.data.total_cents, x.data.paid_on || '', x.data.reference])])), p.write && btn('Iemand van buiten', async () => other()), p.write && btn('Leden toevoegen', async () => pickPlayers(p, 'Wie doet mee?', [...live, ...wait].map((x) => x.data.player), 'Inschrijven', async (ids) => { await post(`camp/${r.id}/enter`, { players: ids }); await refresh() }))),
				due > 0 && hint(`Nog te betalen: ${euro(due)}`), table(I, live, cols, open, 'Nog niemand.')),
			wait.length > 0 && card(`Wachtlijst (${wait.length})`, null, hint('Komt er een plaats vrij, dan schuift de eerste vanzelf op en krijgt een melding.'), table(I, wait, cols.slice(0, 1), open, '')), out.length > 0 && fold(`Uitgeschreven (${out.length})`, table(I, out, cols.slice(0, 1), open, ''))]
	}
	const camps = (p, refresh, notes) => [head('Stages', 'Inschrijven, wachtlijst en betalen', p.write && btn('Stage toevoegen', async () => form(p, null, refresh, { title: 'Nieuwe stage', saved: async (id) => { go('camp/' + id); await refresh() } }), 'primary')), ...notes, card('Stages', null, table(p, p.records.slice().sort((a, b) => b.data.from_on.localeCompare(a.data.from_on)), ['name', 'from_on', ['Ingeschreven', (r) => { const n = inOf(p, r.id), w = n.filter((x) => x.data.status === 'wait').length; return `${n.filter((x) => x.data.status === 'in').length}${r.data.most ? ` van ${r.data.most}` : ''}${w ? `, ${w} wachten` : ''}` }], ['Prijs', (r) => euro(r.data.price_cents), 'num']], (r) => go('camp/' + r.id), 'Nog geen stages.'))]

	// --- surveys -------------------------------------------------------------------------------
	const KINDS = [['one', 'Eén antwoord kiezen'], ['many', 'Meer antwoorden kiezen'], ['scale', 'Cijfer van 1 tot 5'], ['text', 'Vrije tekst']]
	const questionsOf = (r) => { try { return JSON.parse(r.data.questions || '[]') } catch { return [] } }
	const questions = (r, refresh) => {
		const box = h('div', { class: 'cl-questions' })
		const add = (q = { kind: 'one', text: '', options: [], needed: false }) => {
			const text = h('input', { maxlength: 300, value: q.text, 'aria-label': 'Vraag' }), kind = h('select', { 'aria-label': 'Soort' }, KINDS.map(([v, t]) => h('option', { value: v }, t))), options = h('textarea', { rows: 3, placeholder: 'Eén antwoord per regel', 'aria-label': 'Antwoorden', value: q.options.join('\n') }), needed = h('input', { type: 'checkbox', checked: q.needed })
			kind.value = q.kind
			const fit = () => { options.hidden = !['one', 'many'].includes(kind.value) }
			kind.addEventListener('change', fit); fit()
			const el = h('fieldset', {}, h('div', { class: 'ttc-row' }, text, kind), options, h('div', { class: 'ttc-row ttc-between' }, h('label', { class: 'inline' }, needed, 'Verplicht'), h('div', { class: 'ttc-row' }, btn('↑', async () => el.previousElementSibling?.before(el)), btn('Weg', async () => el.remove()))))
			el.get = () => ({ text: text.value, kind: kind.value, options: options.value.split('\n'), needed: needed.checked })
			box.append(el)
		}
		questionsOf(r).forEach(add); if (!box.children.length) add()
		ask('Vragen', [box, h('div', { class: 'ttc-row' }, btn('Vraag toevoegen', async () => { add(); box.lastChild.querySelector('input').focus() }))], [['Bewaren', async () => { await post(`survey/${r.id}/questions`, { questions: [...box.children].map((x) => x.get()) }); await refresh() }, 'primary']])
	}
	const surveyPage = (p, r, refresh) => {
		const q = questionsOf(r), n = kids(p, 'survey_answer').filter((x) => x.data.survey === r.id).length, over = r.data.until && r.data.until < today(), box = h('div'), set = (open) => async () => { await api('POST', 'part/survey/record', { id: r.id, values: { open } }); await refresh() }
		const bar = (o, total) => h('li', {}, h('span', {}, o.text, o.names.length > 0 && small(o.names.join(', '))), h('span', { class: 'cl-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${total ? Math.round(o.n / total * 100) : 0}%` })), h('b', {}, `${o.n}`))
		if (n) api('GET', 'club/survey/' + r.id).then((got) => box.replaceChildren(card(`Antwoorden (${got.count})`, null, got.few ? h('p', {}, 'De enquête is anoniem. Je ziet de antwoorden vanaf drie inzendingen, zodat niemand te herkennen is.') : got.questions.map((x) => h('div', { class: 'cl-result' }, h('h4', {}, x.text), h('p', { class: 'ttc-muted ttc-small' }, `${x.count} ${x.count === 1 ? 'antwoord' : 'antwoorden'}${x.mean === null ? '' : `, gemiddeld ${String(x.mean).replace('.', ',')} op 5`}`),
			x.kind === 'text' ? h('ul', { class: 'cl-texts' }, x.texts.map((t) => h('li', { class: 'ttc-text' }, t.text, t.name && small(t.name)))) : h('ul', { class: 'cl-bars' }, x.options.map((o) => bar(o, x.count)))))))).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		return [back('survey', 'Enquêtes'), head(r.data.title, [r.data.open && !over ? 'Open' : 'Gesloten', r.data.until && `tot en met ${DAY(r.data.until)}`, r.data.anonymous ? 'anoniem' : 'met naam', `${n} ${n === 1 ? 'antwoord' : 'antwoorden'}`].filter(Boolean).join(' · '), p.write && [q.length > 0 && btn(r.data.open ? 'Sluiten' : 'Openzetten', set(!r.data.open), r.data.open ? '' : 'primary'), btn('Wijzigen', async () => editor(p, r, refresh, { hide: ['open'], deleted: async () => { go('survey'); await refresh() } }))]),
			box, card(`Vragen (${q.length})`, p.write && !n && btn(q.length ? 'Vragen wijzigen' : 'Vragen schrijven', async () => questions(r, refresh), q.length ? '' : 'primary'), q.length ? h('ol', { class: 'cl-asked' }, q.map((x) => h('li', {}, x.text, small([KINDS.find((y) => y[0] === x.kind)[1], x.options.join(' / '), x.needed && 'verplicht'].filter(Boolean).join(' · '))))) : h('p', { class: 'ttc-muted' }, 'Schrijf de vragen en zet de enquête daarna open.'), n > 0 && hint('Er zijn al antwoorden, dus de vragen liggen vast.'))]
	}
	const surveys = (p, refresh, notes) => [head('Enquêtes', 'Leden en ouders antwoorden in hun ledenpagina, één keer per e-mailadres', p.write && btn('Enquête toevoegen', async () => editor(p, null, refresh, { title: 'Nieuwe enquête', hide: ['open'], saved: async (id) => { go('survey/' + id); await refresh() } }), 'primary')), ...notes, card('Enquêtes', null, table(p, p.records.slice().sort((a, b) => b.changed_at - a.changed_at), ['title', ['Stand', (r) => r.data.open && !(r.data.until && r.data.until < today()) ? tag('ok', 'Open') : tag('', 'Gesloten')], ['Antwoorden', (r) => String(kids(p, 'survey_answer').filter((x) => x.data.survey === r.id).length), 'num']], (r) => go('survey/' + r.id), 'Nog geen enquêtes.'))]

	const two = (part, list, page) => ({ list: (p, refresh, redraw, notes = []) => { if (!sub()) return list(p, refresh, notes); const r = p.records.find((x) => x.id === sub()); if (!r) { go(part); return [] } return page(p, r, refresh) } })
	return { shop_item: two('shop_item', shopPage, itemPage), ladder: two('ladder', ladders, ladderPage), club_tour: two('club_tour', tours, tourPage), camp: two('camp', camps, campPage), survey: two('survey', surveys, surveyPage) }
}
