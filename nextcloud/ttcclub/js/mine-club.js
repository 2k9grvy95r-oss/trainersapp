/* The page "Club" for members and parents: shop, ladder, tournaments, camps and surveys. Used by mine.js. */
window.ttcMineClub = (k) => {
	'use strict'
	const { h, api, set, say, btn, sheet, copy, card, row, date, day, full, big, euro, update, several, me } = k
	const order = window.ttcOrder(h), tour = window.ttcTour(h)
	const name = (id) => me().people.find((p) => p.id === id)?.first || ''
	const buyers = () => me().people.filter((p) => p.is === 'parent' || !p.minor)
	const text = (s) => s && h('p', { class: 'details' }, s)
	const short = (d) => day(d, { day: 'numeric', month: 'long' })
	const post = (path, body) => api('POST', 'club/' + path, body)
	let part = null, kind = ''

	// --- shop ----------------------------------------------------------------------------------
	const KINDS = { wear: $t('Kledij'), rubber: $t('Rubbers'), gear: $t('Materiaal') }, AXES = [['size', $t('Maat')], ['thickness', $t('Dikte')], ['color', $t('Kleur')], ['other', $t('Keuze')]]
	const SPOT = 'ttc-mijn-mandje'
	const basket = () => { try { const b = JSON.parse(localStorage.getItem(SPOT)); return b?.lines ? b : { lines: [] } } catch { return { lines: [] } } }
	const keep = (b) => { try { localStorage.setItem(SPOT, JSON.stringify(b)) } catch { throw new Error($t('Je mandje kan niet bewaard worden op dit toestel.')) } }
	const label = (c) => [c.size, c.thickness && (/^\d+([.,]\d+)?$/.test(c.thickness) ? c.thickness + $t(' mm') : c.thickness), c.color, c.other].filter(Boolean).join(', ')
	/** The lines of the basket that are still for sale. */
	const lines = () => basket().lines.flatMap((l) => { const i = me().shop?.items.find((x) => x.choices.some((c) => c.id === l.v)), c = i?.choices.find((x) => x.id === l.v); return c ? [{ ...l, item: i, choice: c }] : [] })
	const photos = new Map()
	/** Pictures need the sign of this page, so they are fetched and not linked. */
	const photo = (i, cls) => {
		if (!i.photo) return null
		const img = h('img', { class: cls, alt: '' }), at = i.id + i.photo
		if (!photos.has(at)) photos.set(at, fetch(`${set.base}/api/club/shop/${i.id}/photo?v=${encodeURIComponent(String(i.photo).slice(-12))}`, { headers: { 'X-Mijn': '1' }, credentials: 'same-origin' }).then(async (r) => { if (!r.ok) throw new Error(); return URL.createObjectURL(await r.blob()) }))
		photos.get(at).then((u) => { img.src = u }).catch(() => { photos.delete(at); img.remove() })
		return img
	}
	const priceOf = (i) => { const all = i.choices.map((c) => c.cents), low = Math.min(...all); return (Math.max(...all) > low ? $t('vanaf ') : '') + euro(low) }
	const sold = (i) => !i.more && i.choices.every((c) => c.left <= 0)
	const item = (i) => {
		const axes = AXES.map(([a, t]) => [a, a === 'other' && i.option ? i.option : t, [...new Set(i.choices.map((c) => c[a]).filter(Boolean))]]).filter((x) => x[2].length)
		const now = Object.fromEntries(axes.filter((x) => x[2].length === 1).map((x) => [x[0], x[2][0]])), box = h('div', { class: 'cl-choose' }), state = h('p', { 'aria-live': 'polite' }), answer = h('input', { maxlength: 120 })
		let n = 1
		const found = () => axes.every(([a]) => now[a]) ? i.choices.find((c) => AXES.every(([a]) => (c[a] || null) === (now[a] || null))) : null
		const fits = (a, v) => i.choices.some((c) => c[a] === v && axes.every(([b]) => b === a || !now[b] || c[b] === now[b]) && (i.more || c.left > 0))
		const out = h('output', { 'aria-label': $t('Aantal') }), less = btn('−', async () => { n--; fill() }, { 'aria-label': $t('Een minder') }), more = btn('+', async () => { n++; fill() }, { 'aria-label': $t('Een meer') })
		const go = h('button', { type: 'button', class: 'main wide' }, $t('In mijn mandje'))
		const fill = () => {
			const c = found(), most = c ? (i.more ? 20 : c.left) : 1
			n = Math.max(1, Math.min(n, most || 1)); out.textContent = String(n); less.disabled = n < 2; more.disabled = n >= most
			box.replaceChildren(...axes.map(([a, t, values]) => h('fieldset', {}, h('legend', {}, t), h('div', { class: 'pick' }, values.map((v) => btn(a === 'thickness' ? label({ thickness: v }) : v, async () => { if (!fits(a, v)) for (const [b] of axes) if (b !== a) delete now[b]; now[a] = v; n = 1; fill() }, { 'aria-pressed': String(now[a] === v), class: fits(a, v) ? '' : 'none' }))))))
			state.replaceChildren(...(c ? [h('strong', {}, euro(c.cents)), ` ${c.left > 0 ? (c.left < 4 ? $t`Nog ${c.left} op voorraad` : $t('Op voorraad')) : i.more ? $t('Niet op voorraad, de club bestelt het voor je') : $t('Uitverkocht')}`] : [axes.length ? $t('Maak je keuze.') : '']))
			go.disabled = !c || (!i.more && c.left <= 0)
		}
		const add = (close) => { go.addEventListener('click', () => { try { const c = found(), b = basket(), was = b.lines.find((l) => l.v === c.id && (l.answer || '') === answer.value.trim()); if (was) was.n = Math.min(50, was.n + n); else b.lines.push({ v: c.id, n, answer: answer.value.trim() }); keep({ ...b, key: null }); close(); update(me(), $t('In je mandje.')) } catch (e) { say(e.message, true) } }); return go }
		fill()
		sheet(i.name, [photo(i, 'cl-big'), text(i.details), box, i.ask && h('label', {}, i.ask, answer), h('div', { class: 'row' }, h('span', { class: 'or-count' }, less, out, more)), state], add)
	}
	const showBasket = () => {
		const box = h('div', { class: 'or-form' }), note = h('input', { maxlength: 300 }), who = h('select', {}, buyers().map((p) => h('option', { value: p.id }, p.name)))
		let close = null
		const fill = () => {
			const all = lines(), step = (l, d) => async () => { const b = basket(), x = b.lines.find((y) => y.v === l.v && (y.answer || '') === (l.answer || '')); x.n += d; b.lines = b.lines.filter((y) => y.n > 0); keep({ ...b, key: null }); fill(); update(me()) }
			box.replaceChildren(...(all.length ? [h('ul', { class: 'or-list' }, all.map((l) => h('li', {}, h('span', {}, h('strong', {}, l.item.name), h('span', { class: 'small' }, [label(l.choice), l.answer, euro(l.choice.cents)].filter(Boolean).join(', '))), h('span', { class: 'or-count' }, btn('−', step(l, -1), { 'aria-label': $t`Een ${l.item.name} minder` }), h('output', {}, String(l.n)), btn('+', step(l, 1), { 'aria-label': $t`Een ${l.item.name} meer`, disabled: l.n >= (l.item.more ? 50 : l.choice.left) }))))),
				h('p', { class: 'or-sum' }, $t('Totaal '), h('strong', {}, euro(all.reduce((t, l) => t + l.n * l.choice.cents, 0)))), buyers().length > 1 && h('label', {}, $t('Voor wie?'), who), h('label', {}, $t('Opmerking (mag leeg blijven)'), note), btn($t('Bestellen'), async () => {
					const b = basket(); if (!b.key) { b.key = order.key(); keep(b) } // the same order never counts twice, also when the line drops
					const got = await post('shop', { player: buyers().length > 1 ? who.value : buyers()[0].id, order: { key: b.key, note: note.value, lines: all.map((l) => ({ v: l.v, n: l.n, answer: l.answer || '' })) } })
					keep({ lines: [] }); close(); update(got.me); bought(got.placed, true)
				}, { class: 'main wide' }), h('p', { class: 'small' }, $t('Je betaalt met een overschrijving. De gegevens krijg je na het bestellen.'))] : [h('p', {}, $t('Je mandje is leeg.'))]).filter(Boolean))
		}
		fill()
		close = sheet($t('Mijn mandje'), box)
	}
	const STATE = { open: ['wait2', $t('Besteld')], ready: ['', $t('Ligt klaar')], done: ['', $t('Afgehaald')], cancelled: ['off', $t('Geannuleerd')] }
	const bought = (o, fresh = false) => sheet(fresh ? $t('Bedankt voor je bestelling') : $t('Bestelling'), [o.status === 'ready' && h('p', {}, $t('Je bestelling ligt klaar. Je kunt ze afhalen in de club.')), o.status === 'cancelled' ? h('p', {}, $t('Deze bestelling is geannuleerd.')) : order.receipt({ ...o, status: o.due > 0 ? 'open' : 'paid' }, copy)], (close) => o.status === 'open' && !o.paid_on && btn($t('Bestelling annuleren'), async () => { update(await post(`shop/${o.id}/cancel`), $t('De bestelling is geannuleerd.')); close() }, { class: 'wide' }))
	const shop = () => {
		const s = me().shop, kinds = Object.keys(KINDS).filter((x) => s.items.some((i) => i.kind === x)), n = lines().reduce((t, l) => t + l.n, 0), now = kinds.includes(kind) ? kind : ''
		return [n > 0 && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, $t('Mijn mandje')), h('span', {}, n === 1 ? $t('1 artikel') : $t`${n} artikelen`)), btn($t('Bekijken'), async () => showBasket(), { class: 'main' }))),
			s.orders.length > 0 && card($t('Mijn bestellingen'), h('ul', {}, s.orders.map((o) => row(null, o.lines.map((l) => `${l.n} × ${l.name}`).join(', '), [`${full(o.day)}, ${euro(o.cents)}`, o.due > 0 && $t('Nog te betalen')], [h('span', { class: 'tag ' + STATE[o.status][0] }, STATE[o.status][1]), btn($t('Bekijken'), async () => bought(o))])))),
			s.items.length > 0 && card(null, kinds.length > 1 && h('div', { class: 'pick wrap' }, [['', $t('Alles')], ...kinds.map((x) => [x, KINDS[x]])].map(([v, t]) => btn(t, async () => { kind = v; update(me()) }, { 'aria-pressed': String(now === v) }))),
				buyers().length ? null : h('p', { class: 'small' }, $t('Een ouder bestelt voor jou.')), h('div', { class: 'cl-shop' }, s.items.filter((i) => !now || i.kind === now).map((i) => h('button', { type: 'button', onclick: () => buyers().length ? item(i) : say($t('Een ouder bestelt voor jou.')) }, i.photo ? photo(i, '') : h('span', { class: 'cl-none', 'aria-hidden': 'true' }, i.name.slice(0, 1)), h('strong', {}, i.name), h('span', {}, sold(i) ? $t('Uitverkocht') : priceOf(i))))))]
	}

	// --- ladder --------------------------------------------------------------------------------
	const ladders = () => me().ladders.flatMap((l) => {
		const mine = (m, what) => { const s = tour.result(m.a, m.b, l.best_of); sheet($t('Uitslag ingeven'), [s.el, h('p', { class: 'small' }, what)], (close) => btn($t('Bewaren'), async () => { const [sa, sb] = s.value(); update(await post('ladder/match/' + m.id, { sa, sb }), $t('Bewaard.')); close() }, { class: 'main wide' })) }
		const others = me().people.filter((p) => !l.mine.some((x) => x.player === p.id)), of = new Map(l.mine.map((x) => [x.row, x])), can = l.mine.filter((x) => x.can.length)
		const own = (id) => { const x = of.get(id); sheet($t`${name(x.player)} op de ladder`, h('p', {}, $t('Bij een pauze behoud je je plaats, maar niemand kan je uitdagen.')), (close) => [btn(x.paused ? $t('Ik doe weer mee') : $t('Even niet meedoen'), async () => { update(await post('ladder/row/' + id, { do: x.paused ? 'back' : 'pause' }), $t('Bewaard.')); close() }, { class: 'wide' }), btn($t('Van de ladder gaan'), async () => { update(await post('ladder/row/' + id, { do: 'leave' }), $t('Je staat niet meer op de ladder.')); close() }, { class: 'wide' })]) }
		const challenge = (r) => { const who = can.filter((x) => x.can.includes(r.id)); sheet($t`${r.name} uitdagen?`, h('p', {}, $t`Spreek samen af en speel binnen ${l.days} dagen. Win je, dan neem je de plaats over.`), (close) => who.map((x) => btn(who.length > 1 || several() ? $t`${name(x.player)} daagt uit` : $t('Uitdagen'), async () => { update(await post(`ladder/row/${x.row}/challenge`, { other: r.id }), $t`${r.name} krijgt een melding.`); close() }, { class: 'main wide' }))) }
		return [card(l.name, text(l.info), l.open.filter((m) => m.mine).map((m) => h('div', { class: 'row cl-now' }, h('div', { class: 'text' }, h('strong', {}, $t`${m.a} tegen ${m.b}`), h('span', {}, $t`Te spelen voor ${short(m.until)}`)), btn($t('Uitslag'), async () => mine(m, $t('Eén van jullie geeft de uitslag in. De ander krijgt een melding.')), { class: 'main' }))),
			h('ol', { class: 'cl-ladder' }, l.rows.map((r, n) => h('li', { class: r.mine ? 'mine' : null }, h('b', {}, String(n + 1)), h('span', {}, r.name, r.paused && h('small', {}, $t(' (pauze)'))), r.mine ? btn('…', async () => own(r.id), { 'aria-label': $t`Meer over ${r.name}` }) : can.some((x) => x.can.includes(r.id)) && btn($t('Uitdagen'), async () => challenge(r), { 'aria-label': $t`${r.name} uitdagen` })))),
			l.join && others.length > 0 && h('div', { class: 'row' }, others.map((p) => btn(several() ? $t`${p.first} doet mee` : $t('Ik doe mee'), async () => update(await post(`ladder/${l.id}/join`, { player: p.id }), $t`${p.first} staat onderaan de ladder.`)))),
			h('p', { class: 'small' }, $t`Je daagt iemand uit die hoogstens ${l.reach} ${l.reach === 1 ? $t('plaats') : $t('plaatsen')} hoger staat.`)),
		(l.done.length > 0 || l.open.some((m) => !m.mine)) && card($t('Uitdagingen'), h('ul', {}, l.open.filter((m) => !m.mine).map((m) => row(null, $t`${m.a} tegen ${m.b}`, $t`Te spelen voor ${short(m.until)}`, null)), l.done.map((m) => row(null, $t`${m.a} tegen ${m.b}`, short(m.played_on), h('strong', {}, `${m.sa}-${m.sb}`)))))]
	})

	// --- tournaments ---------------------------------------------------------------------------
	const tours = () => me().tours.map((t) => {
		const pick = (m) => t.self && m.mine && m.sa === null && !['signup', 'done'].includes(t.stage) && (() => { const s = tour.result(m.a, m.b, t.best_of); sheet($t('Uitslag ingeven'), s.el, (close) => btn($t('Bewaren'), async () => { const [sa, sb] = s.value(); update(await post('tour/match/' + m.id, { sa, sb }), $t('Bewaard.')); close() }, { class: 'main wide' })) })
		const free = t.most === null || t.entries.length < t.most
		return card(null, h('div', { class: 'row' }, date(t.day), h('div', { class: 'text' }, h('strong', {}, t.name), h('span', {}, [t.start_time, t.location].filter(Boolean).join(', ')), t.stage === 'signup' && h('span', {}, !t.open ? $t('Inschrijven is afgesloten') : free ? $t`Inschrijven tot en met ${short(t.until)}` : $t('Volzet')))), text(t.info),
			t.open && h('div', { class: 'row' }, me().people.map((p) => { const on = t.entries.some((e) => e.player === p.id); return (on || free) && btn((several() ? `${p.first}: ` : '') + (on ? $t('toch niet meespelen') : $t('inschrijven')), async () => update(await post(`tour/${t.id}/enter`, { player: p.id, in: !on }), on ? $t`${p.first} is uitgeschreven.` : $t`${p.first} is ingeschreven.`), on ? {} : { class: 'main' }) })),
			tour.view(t, pick), t.entries.length > 0 && t.stage === 'signup' && h('details', {}, h('summary', {}, t.entries.length === 1 ? $t('1 deelnemer') : $t`${t.entries.length} deelnemers`), h('ul', { class: 'plain' }, t.entries.map((e) => h('li', {}, e.name, e.ranking && ` (${e.ranking})`)))))
	})

	// --- camps ---------------------------------------------------------------------------------
	const camps = () => me().camps.map((c) => {
		const enter = (p) => { const i = h('input', { maxlength: 300 }); sheet(`${c.name}: ${p.first}`, [h('p', {}, c.left === 0 ? $t('De stage is volzet. Je komt op de wachtlijst en krijgt een melding zodra er een plaats vrij is.') : c.price_cents ? $t`Deelnemen kost ${euro(c.price_cents)}. Hoe je betaalt, zie je na het inschrijven.` : $t('Deelnemen is gratis.')), c.ask && h('label', {}, c.ask, i)], (close) => btn(c.left === 0 ? $t('Op de wachtlijst') : $t('Inschrijven'), async () => { update(await post(`camp/${c.id}/enter`, { player: p.id, answer: i.value }), c.left === 0 ? $t`${p.first} staat op de wachtlijst.` : $t`${p.first} is ingeschreven.`); close() }, { class: 'main wide' })) }
		const mine = (p, x) => sheet(`${c.name}: ${p.first}`, [x.answer && h('p', {}, `${c.ask || $t('Antwoord')}: ${x.answer}`), x.status === 'in' && order.receipt({ lines: [{ n: 1, name: c.name, cents: x.cents }], cents: x.cents, status: x.due > 0 ? 'open' : 'paid', iban: c.iban, reference: x.reference }, copy)], (close) => p.decides && !x.paid_on && btn(x.status === 'wait' ? $t('Van de wachtlijst gaan') : $t('Uitschrijven'), async () => { update(await post(`camp/${c.id}/leave`, { player: p.id }), $t`${p.first} is uitgeschreven.`); close() }, { class: 'wide' }))
		return card(null, h('div', { class: 'row' }, date(c.from_on), h('div', { class: 'text' }, h('strong', {}, c.name), h('span', {}, c.until_on === c.from_on ? big(day(c.from_on)) : $t`${short(c.from_on)} tot ${short(c.until_on)}`), h('span', {}, [[c.start_time, c.end_time].filter(Boolean).join($t(' tot ')), c.location].filter(Boolean).join(', ')), h('span', {}, [c.price_cents ? euro(c.price_cents) : $t('Gratis'), c.open && c.left !== null && (c.left === 0 ? $t('volzet, wachtlijst') : $t`nog ${c.left} ${c.left === 1 ? $t('plaats') : $t('plaatsen')}`), c.open ? c.deadline && $t`inschrijven tot en met ${short(c.deadline)}` : $t('inschrijven is afgesloten')].filter(Boolean).join(', ')))), text(c.info),
			h('ul', { class: 'plain' }, me().people.map((p) => { const x = c.mine.find((y) => y.player === p.id && y.status !== 'out'); if (!x) return c.open && (p.decides ? row(null, p.first, null, btn($t('Inschrijven'), async () => enter(p), { class: 'main', 'aria-label': $t`${p.first} inschrijven` })) : row(null, p.first, $t('Een ouder schrijft je in.'), null)); return row(null, p.first, x.status === 'wait' && $t`Plaats ${x.turn} op de wachtlijst`, [h('span', { class: 'tag ' + (x.status === 'wait' || x.due > 0 ? 'wait2' : '') }, x.status === 'wait' ? $t('Wachtlijst') : x.due > 0 ? $t('Te betalen') : $t('Ingeschreven')), btn(x.due > 0 && x.status === 'in' ? $t('Betalen') : $t('Bekijken'), async () => mine(p, x))]) })))
	})

	// --- surveys -------------------------------------------------------------------------------
	const survey = (s) => {
		const get = {}
		const field = (q, n) => {
			const title = `${n + 1}. ${q.text}${q.needed ? '' : $t(' (mag leeg blijven)')}`
			if (q.kind === 'text') { const t = h('textarea', { rows: 3, maxlength: 1500 }); get[q.id] = () => t.value.trim() || null; return h('label', {}, title, t) }
			const many = q.kind === 'many', values = q.kind === 'scale' ? [1, 2, 3, 4, 5].map((v) => [v, String(v)]) : q.options.map((t, i) => [i, t])
			const boxes = values.map(([v, t]) => [v, h('input', { type: many ? 'checkbox' : 'radio', name: q.id }), t])
			get[q.id] = () => { const on = boxes.filter((b) => b[1].checked).map((b) => b[0]); return many ? (on.length ? on : null) : on[0] ?? null }
			return h('fieldset', { class: q.kind === 'scale' ? 'cl-scale' : null }, h('legend', {}, title), h('div', {}, boxes.map(([, b, t]) => h('label', { class: 'tick' }, b, t))), q.kind === 'scale' && h('p', { class: 'small' }, $t('1 is niet goed, 5 is heel goed.')))
		}
		sheet(s.title, [text(s.info), h('p', { class: 'small' }, s.anonymous ? $t('Je antwoord is anoniem: het bestuur ziet je naam niet.') : $t('Het bestuur ziet je naam bij je antwoord.')), h('div', { class: 'cl-ask' }, s.questions.map(field))], (close) => btn($t('Versturen'), async () => { update(await post('survey/' + s.id, { answers: Object.fromEntries(Object.entries(get).map(([id, f]) => [id, f()]).filter((x) => x[1] !== null)) }), $t('Bedankt voor je antwoord.')); close() }, { class: 'main wide' }))
	}
	const surveyRow = (s) => row(null, s.title, [s.until && $t`Tot en met ${short(s.until)}`, s.anonymous && $t('Anoniem')], s.done ? h('span', { class: 'tag' }, $t('Ingevuld')) : btn($t('Invullen'), async () => survey(s), { class: 'main' }))
	const surveys = () => [card(null, h('ul', {}, me().surveys.map(surveyRow)))]

	// --- the page ------------------------------------------------------------------------------
	const PARTS = [['shop', $t('Shop'), shop, () => me().shop && (me().shop.items.length || me().shop.orders.length)], ['ladders', $t('Ladder'), ladders, () => me().ladders?.length], ['tours', $t('Tornooien'), tours, () => me().tours?.length], ['camps', $t('Stages'), camps, () => me().camps?.length], ['surveys', $t('Enquêtes'), surveys, () => me().surveys?.length]]
	const there = () => PARTS.filter((x) => x[3]())
	const chosen = () => { const all = there(); return all.find((x) => x[0] === part) || all[0] }
	const body = () => [chosen()[2]()].flat(2).filter(Boolean)
	/** For the menu: id, name and what is worth knowing before opening it. */
	const RIGHT = { shop: () => { const n = lines().reduce((t, l) => t + l.n, 0); return n ? $t`${n} in je mandje` : '' }, tours: () => me().tours.some((t) => t.open) ? $t('Inschrijven kan') : '', camps: () => me().camps.some((c) => c.open) ? $t('Inschrijven kan') : '', surveys: () => { const n = me().surveys.filter((s) => !s.done).length; return n ? $t`${n} in te vullen` : '' } }
	const parts = () => there().map(([id, text]) => [id, text, RIGHT[id]?.() || ''])
	/** What waits for an answer or for money, on the first page. */
	const todo = () => {
		const line = (title, under, to) => row(null, title, under, btn($t('Bekijken'), async () => k.open(() => { part = to })))
		return [...(me().shop?.orders || []).filter((o) => o.status === 'ready' || (o.due > 0 && o.status !== 'cancelled')).map((o) => line(o.status === 'ready' ? $t('Je bestelling ligt klaar') : $t('Bestelling uit de shop'), o.due > 0 ? $t`${euro(o.due)} te betalen` : $t('Af te halen in de club'), 'shop')),
			...(me().ladders || []).flatMap((l) => l.open.filter((m) => m.mine).map((m) => line($t`${m.a} tegen ${m.b}`, $t`${l.name}, te spelen voor ${short(m.until)}`, 'ladders'))),
			...(me().camps || []).flatMap((c) => c.mine.filter((x) => x.status === 'in' && x.due > 0).map((x) => line(`${c.name}: ${name(x.player)}`, $t`${euro(x.due)} te betalen`, 'camps'))),
			...(me().surveys || []).filter((s) => !s.done).map(surveyRow)]
	}
	return { any: () => there().length > 0, body, todo, parts, show: (id) => { part = id }, title: () => chosen()?.[1] || '' }
}
