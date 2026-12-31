/* The exercises, and preparing a training with them. The cards come with the app (see Drills.php); the club adds its own. */
window.ttcDrills = (k) => {
	'use strict'
	const { h, api, btn, run, say, ask, editor, show, by, today, go, start, base } = k, version = 1 // of data/oefenkaarten.zip: one more when it changes, since browsers keep it
	const KINDS = { control: $t('Controle'), footwork: $t('Voetenwerk'), tactical: $t('Tactisch'), warmup: $t('Opwarming') }
	const SIDE = { attack: $t('Aanval'), defense: $t('Verdediging') }, FORM = { single: $t('Enkelvoudig'), combined: $t('Gecombineerd') }, REG = { regular: $t('Regelmatig'), irregular: $t('Onregelmatig') }
	const SERVE = { short: $t('Korte opslag'), long: $t('Lange opslag'), long_backspin: $t('Lange opslag met onderspin'), long_topspin: $t('Lange opslag met overspin') }
	const level = () => start().parts.find((x) => x.part === 'drill')?.level || 'none', on = () => ['read', 'write'].includes(level())
	const day = (d) => new Intl.DateTimeFormat($loc, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
	const plain = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

	// --- the cards -----------------------------------------------------------------------------
	let bank = null
	const own = (r) => ({ k: r.id, own: r, h: r.data.title, t: r.data.kind, p: r.data.steps, i: r.data.info, min: r.data.minutes })
	/** All cards, those of the club first; a variant (45a) has what its card (45) has, unless it says otherwise. */
	const load = async (p) => {
		bank ??= Promise.all([fetch(`${base}/api/drill/cards?v=${version}`, { headers: { Accept: 'application/json' } }).then((r) => { if (!r.ok) throw new Error($t('De oefenbank kan niet geladen worden.')); return r.json() }), api('GET', 'drill/stars')]).catch((e) => { bank = null; throw e })
		const [cards, liked] = await bank, all = new Map()
		if (!cards.full) {
			const bases = new Map()
			for (const c of cards) { const n = c.w !== undefined ? c.k.slice(0, -1) : c.k; if (c.w === undefined) bases.set(n, c); else { const { k: _k, p: _p, w: _w, ...rest } = bases.get(n); for (const [a, v] of Object.entries(rest)) if (c[a] === undefined) c[a] = v; c.of = n } }
			cards.full = true
		}
		p ??= await api('GET', 'part/drill')
		for (const r of p.records.slice().sort(by((x) => x.data.title))) all.set(r.id, own(r))
		for (const c of cards) all.set(c.k, c)
		for (const c of all.values()) c.find ??= plain([c.k, c.h, c.p, c.w, c.i, c.m, KINDS[c.t]].join(' '))
		return { all, stars: new Set(liked.stars), part: p, star: async (key, yes) => { liked.stars = (await api('POST', 'drill/star', { card: key, on: yes })).stars } }
	}
	const title = (c) => c.h || $t`Oefening ${c.k}`
	const tags = (c) => [KINDS[c.t], SIDE[c.a], FORM[c.f], REG[c.r]].filter(Boolean).join(' · ')
	const drawing = (c, cls = 'dr-draw') => c.d && h('img', { class: cls, src: `${base}/api/drill/drawing/${encodeURIComponent(c.d)}?v=${version}`, alt: $t`Tekening van oefening ${c.k}`, loading: 'lazy' })
	const about = (c) => [drawing(c, 'dr-draw big'), window.ttcFilm.can(c.p, c.b) && btn($t('Filmpje bekijken'), async () => window.ttcFilm.open(h, title(c), c.p, c.b)), c.w && h('p', { class: 'dr-variant' }, $t`Variatie: ${c.w}`), c.p && h('p', { class: 'ttc-text dr-steps' }, c.p), c.b && h('p', {}, $t`Herhalen vanaf ${c.b}`), c.i && h('p', { class: 'ttc-text' }, c.i), c.m && h('p', { class: 'ttc-text ttc-muted' }, c.m)]

	/** Searching the cards. tap(card, draw) is what happens on a tap; draw() shows the list again. */
	const browser = (b, tap, kind = '') => {
		const list = h('div', { class: 'dr-list' }), count = h('p', { class: 'ttc-muted ttc-small', role: 'status' })
		const pick = (label, options) => { const s = h('select', { 'aria-label': label, onchange: () => draw() }, h('option', { value: '' }, label), Object.entries(options).map(([v, t]) => h('option', { value: v }, t))); return s }
		const find = h('input', { type: 'search', placeholder: $t('Nummer of woorden, bijvoorbeeld: rughand topspin'), 'aria-label': $t('Oefening zoeken'), oninput: () => draw() })
		const t = pick($t('Alle soorten'), KINDS), a = pick($t('Elk spel'), SIDE), f = pick($t('Elke vorm'), FORM), r = pick($t('Elk verloop'), REG), s = pick($t('Elke opslag'), SERVE), which = pick($t('Alle oefeningen'), { star: $t('Mijn favorieten'), own: $t('Van de club'), card: $t('Zonder variaties') })
		t.value = kind
		let most = 24
		const draw = (keep = false) => {
			if (!keep) most = 24
			const words = plain(find.value).split(/\s+/).filter(Boolean), number = words.length === 1 && /^\d+[a-d]?$/.test(words[0]) ? words[0] : null
			const got = [...b.all.values()].filter((c) => (number ? c.k === number || c.of === number : words.every((w) => c.find.includes(w))) && (!t.value || c.t === t.value) && (!a.value || c.a === a.value) && (!f.value || c.f === f.value) && (!r.value || c.r === r.value) && (!s.value || c.s?.includes(s.value))
				&& (which.value === 'star' ? b.stars.has(c.k) : which.value === 'own' ? c.own : which.value === 'card' ? !c.of : true))
			count.textContent = got.length === 1 ? $t('1 oefening') : $t`${got.length.toLocaleString($loc)} oefeningen`
			list.replaceChildren(...got.slice(0, most).map((c) => h('button', { type: 'button', class: 'dr-card', onclick: () => tap(c, () => draw(true)) }, drawing(c) || h('span', { class: 'dr-none', 'aria-hidden': 'true' }, KINDS[c.t].slice(0, 1)), h('span', { class: 'dr-what' }, h('strong', {}, title(c), b.stars.has(c.k) && ' ★'), h('span', {}, tags(c)), (c.w || c.own?.data.steps || c.p) && h('span', { class: 'dr-short' }, c.w || c.p.replace(/\n/g, ' '))))),
				...(got.length > most ? [btn($t`Meer tonen (nog ${got.length - most})`, async () => { most += 48; draw(true) })] : []))
		}
		draw()
		return { el: h('div', { class: 'dr-browse' }, find, h('div', { class: 'dr-filters' }, t, which, a, f, r, s), count, list), draw }
	}
	const star = (b, c, done) => [b.stars.has(c.k) ? $t('Uit mijn favorieten') : $t('Bij mijn favorieten'), async () => { const yes = !b.stars.has(c.k); await b.star(c.k, yes); yes ? b.stars.add(c.k) : b.stars.delete(c.k); done() }]
	const family = (b, c) => { const n = c.of || c.k, all = c.own ? [] : [...b.all.values()].filter((x) => x.k === n || x.of === n); return all.length > 1 ? all : [] }
	/** One card in a window; acts(card) = the buttons. */
	const open = (b, c, acts) => { const all = family(b, c); let d; ask(title(c), d = h('div', { class: 'dr-one' }, h('p', { class: 'ttc-muted' }, [tags(c), c.s?.map((x) => SERVE[x]).join(' of '), c.min && $t`${c.min} minuten`].filter(Boolean).join(' · ')), about(c), all.length > 0 && h('div', { class: 'ttc-row', role: 'group', 'aria-label': $t('Variaties') }, all.map((x) => h('button', { type: 'button', 'aria-pressed': String(x === c), onclick: () => { if (x === c) return; d.closest('dialog').close(); open(b, x, acts) } }, x.k)))), acts(c)) }

	/** Puts a card in one of the trainings that come. */
	const intoTraining = async (c) => {
		const p = await api('GET', 'part/training_group'), coming = (p.children.training?.records || []).filter((t) => t.data.date >= today() && !t.data.cancelled).sort(by((t) => t.data.date, (t) => t.data.start_time)).slice(0, 40)
		if (!p.write || !coming.length) return ask($t('In een training zetten'), h('p', {}, p.write ? $t('Er staan nog geen trainingen gepland.') : $t('Je mag de trainingen niet wijzigen.')), [])
		const which = h('select', {}, coming.map((t) => h('option', { value: t.id }, `${day(t.data.date)}, ${p.records.find((g) => g.id === t.data.group)?.data.name || ''}`))), part = h('select', {}), save = {}
		const fill = async () => { Object.assign(save, await api('GET', 'drill/program/' + which.value)); part.replaceChildren(...(save.blocks.length ? save.blocks.map((x, n) => h('option', { value: n }, x.name)) : [h('option', { value: '' }, $t('Oefeningen (nieuw deel)'))])); const fit = save.blocks.findIndex((x) => x.type === c.t); if (fit >= 0) part.value = String(fit) }
		which.addEventListener('change', () => fill().catch((e) => say(e.message, true)))
		await fill()
		ask($t`${title(c)} in een training`, h('div', { class: 'ttc-grid' }, h('label', { class: 'wide' }, $t('Training'), which), h('label', { class: 'wide' }, $t('Deel'), part)), [[$t('Toevoegen'), async () => {
			const blocks = save.blocks.length ? save.blocks : [{ name: $t('Oefeningen'), items: [] }]
			blocks[Number(part.value) || 0].items.push({ card: c.k, ...(c.min ? { minutes: c.min } : {}) })
			await api('POST', 'drill/program/' + which.value, { blocks, rev: save.rev }); say($t('Toegevoegd.'))
		}, 'primary']])
	}
	const page = (p, refresh, notes) => {
		const box = h('section', { class: 'ttc-card' }, h('p', { class: 'ttc-muted' }, $t('De oefenbank wordt geladen…'))), trains = start().parts.some((x) => x.part === 'training_group' && x.level === 'write')
		load(p).then((b) => { const x = browser(b, (c, draw) => open(b, c, (y) => [trains && [$t('In een training zetten'), async () => { await intoTraining(y) }, 'primary'], star(b, y, draw), y.own && p.write && [$t('Wijzigen'), async () => { editor(p, y.own, refresh, { title: title(y) }) }]])); box.replaceChildren(x.el) }).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, $t('Oefenbank')), h('p', { class: 'ttc-muted' }, $t('Alle oefenkaarten met hun variaties, en de oefeningen van je club'))), p.write && btn($t('Eigen oefening toevoegen'), async () => editor(p, null, refresh, { title: $t('Nieuwe oefening') }), 'primary')), ...(notes || []), box]
	}

	// --- preparing a training ------------------------------------------------------------------
	const draw3 = (n) => `${base}/api/drill/drawing/${encodeURIComponent(n)}?v=${version}`, rates = window.ttcRate({ h, say, drawing: draw3 }), follows = () => start().parts.find((x) => x.part === 'assessment')?.level === 'write'
	const judge = (id, title, part = null) => rates.open(title, { get: () => api('GET', 'drill/rate/' + id), set: (values) => api('POST', 'drill/rate/' + id, { values }) }, part)
	const gone = new Set() // the trainings of which the day has come
	const clock = (from, n) => { if (!from) return ''; const [a, b] = from.split(':').map(Number), m = a * 60 + b + n; return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
	const minutesOf = (b) => b.minutes || b.items.reduce((t, i) => t + (i.minutes || 0), 0)
	/** The card on the page of a training. It saves after every change. */
	const chrono = window.ttcRun({ h, drawing: draw3, rate: { may: (id) => follows() && gone.has(id), fits: rates.ratable, open: judge, say } })
	const preparation = (p, t) => {
		if (t.data.date <= today()) gone.add(t.id)
		const group = () => p.records.find((g) => g.id === t.data.group)?.data.name || $t('Training')
		const judging = () => follows() && gone.has(t.id) && !editing && btn($t('Beoordelen'), async () => judge(t.id, group()))
		const propose = () => rates.propose($t('Voorstel voor deze training'), { full: blocks.length > 0, get: (seed) => api('GET', `drill/propose/${t.id}?seed=${seed}`), plan: (x) => chrono.plan(x, t.data.start_time), use: (next) => keep(next) })
		const told = () => blocks.map((x) => ({ ...x, items: x.items.map((i) => { const c = i.card && b?.all.get(i.card); return { title: c ? c.h : i.name || (i.card ? '' : i.text), card: i.card, variant: c?.w, text: c?.p, info: c?.i, repeat: c?.b, draw: c?.d, minutes: i.minutes, note: i.note } }) }))
		const box = h('section', { class: 'ttc-card dr-prep' }, h('h3', {}, $t('Voorbereiding')), h('p', { class: 'ttc-muted' }, $t('Laden…')))
		const length = t.data.end_time ? (Date.parse(`2000-01-01T${t.data.end_time}Z`) - Date.parse(`2000-01-01T${t.data.start_time}Z`)) / 60000 : 0
		let blocks = [], rev = '', b = null, editing = false, going = Promise.resolve()
		const keep = (next = blocks) => { // one after the other, so that each knows what the one before wrote
			const job = going.then(async () => { try { rev = (await api('POST', 'drill/program/' + t.id, { blocks: next, rev })).rev; blocks = next } finally { draw() } })
			going = job.catch(() => {})
			return job
		}
		const change = (f) => { const next = structuredClone(blocks); f(next); return keep(next) }
		const small = (text, label, f, off = false) => { const x = btn(text, f); x.setAttribute('aria-label', label); x.disabled = off; return x }
		const choose = (n) => { let d; const x = browser(b, (c) => open(b, c, (y) => [[$t('Kiezen'), async () => { await change((next) => next[n].items.push({ card: y.k, ...(y.min ? { minutes: y.min } : {}) })); d.closest('dialog')?.close(); say($t`${title(y)} staat bij ${blocks[n].name}.`) }, 'primary']]), blocks[n].type || ''); ask($t`Oefening voor ${blocks[n].name}`, d = x.el, []) }
		const block = (n) => {
			const x = blocks[n] || {}, name = h('input', { maxlength: 80, value: x.name || '' }), minutes = h('input', { type: 'number', min: 1, max: 300, value: x.minutes || '' }), info = h('textarea', { rows: 3, maxlength: 500, value: x.info || '' })
			ask(blocks[n] ? x.name : $t('Deel toevoegen'), h('div', { class: 'ttc-grid' }, h('label', {}, $t('Naam'), name), h('label', {}, $t('Minuten'), minutes), h('label', { class: 'wide' }, $t('Uitleg'), info)), [[$t('Bewaren'), async () => { await change((next) => { next[n] = { ...next[n], name: name.value, info: info.value, minutes: minutes.value ? Number(minutes.value) : null, items: next[n]?.items || [] } }) }, 'primary'],
				blocks[n] && [$t('Deel wissen'), async () => { await change((next) => next.splice(n, 1)) }, 'error']])
		}
		const item = (n, m) => {
			const i = blocks[n].items[m] || {}, c = i.card && b?.all.get(i.card), text = h('textarea', { rows: 3, maxlength: 1000, value: i.text || '' }), minutes = h('input', { type: 'number', min: 1, max: 300, value: i.minutes || '' }), note = h('textarea', { rows: 2, maxlength: 500, value: i.note || '', placeholder: $t('Bijvoorbeeld: punt maken na 5 ballen') }), to = h('select', {}, blocks.map((x, y) => h('option', { value: y }, x.name)))
			to.value = String(n)
			ask(i.card ? (c ? title(c) : i.name || i.card) : blocks[n].items[m] ? $t('Vrije tekst') : $t`Vrije tekst bij ${blocks[n].name}`, [!i.card && h('label', {}, $t('Wat doen jullie?'), text), h('div', { class: 'ttc-grid' }, h('label', {}, $t('Minuten'), minutes), blocks[n].items[m] && h('label', {}, $t('Deel'), to)), h('label', {}, $t('Nota'), note)],
				[[$t('Bewaren'), async () => { await change((next) => { const now = { ...i, text: text.value, note: note.value, minutes: minutes.value ? Number(minutes.value) : null }, y = Number(to.value); if (y === n) next[n].items[m] = now; else { next[n].items.splice(m, 1); next[y].items.push(now) } }) }, 'primary'], blocks[n].items[m] && [$t('Weghalen'), async () => { await change((next) => next[n].items.splice(m, 1)) }, 'error']])
		}
		const from = async () => { // start from something that is there
			const forms = (p.children.training_form?.records || []).slice().sort(by((x) => x.data.name)), old = (p.children.training?.records || []).filter((x) => x.id !== t.id && x.data.prepared !== null && x.data.prepared !== undefined).sort((x, y) => y.data.date.localeCompare(x.data.date)).slice(0, 40)
			const pick = h('select', { 'aria-label': $t('Beginnen van') }, h('option', { value: '60' }, $t('Training van 60 minuten')), forms.length > 0 && h('optgroup', { label: $t('Sjablonen van de club') }, forms.map((x) => h('option', { value: 'form/' + x.id }, x.data.name))), old.length > 0 && h('optgroup', { label: $t('Vorige trainingen') }, old.map((x) => h('option', { value: 'program/' + x.id }, `${day(x.data.date)}, ${p.records.find((g) => g.id === x.data.group)?.data.name || ''}`))))
			ask($t('Beginnen van een voorbeeld'), [h('label', {}, $t('Welk voorbeeld?'), pick), blocks.length > 0 && h('p', { class: 'ttc-note' }, $t('Wat er nu staat, wordt vervangen.'))], [[$t('Overnemen'), async () => { await keep(pick.value === '60' ? rates.start() : (await api('GET', 'drill/' + pick.value)).blocks) }, 'primary'], pick.querySelectorAll('optgroup').length > 0 && forms.length > 0 && [$t('Sjabloon wissen'), async () => { if (!pick.value.startsWith('form/')) throw new Error($t('Kies eerst een sjabloon van de club.')); await api('POST', `part/training_form/record/${pick.value.slice(5)}/delete`); p.children.training_form.records = p.children.training_form.records.filter((x) => x.id !== pick.value.slice(5)); say($t('Het sjabloon is gewist.')) }, 'error']])
		}
		const line = (i, n, m) => {
			const c = i.card && b?.all.get(i.card), text = i.card ? (c ? title(c) : i.name || $t`Oefening ${i.card}`) : i.text
			return h('li', {}, h('div', { class: 'dr-item' }, c?.d && h('button', { type: 'button', class: 'dr-look', 'aria-label': $t`${text} bekijken`, onclick: () => open(b, c, () => []) }, drawing(c)), h('div', { class: 'dr-what' }, h('strong', { class: 'ttc-text' }, text), h('span', {}, [i.minutes && $t`${i.minutes} min`, c && KINDS[c.t]].filter(Boolean).join(' · ')), c && h('span', { class: 'ttc-text dr-steps' }, [c.w && $t`Variatie: ${c.w}`, c.p].filter(Boolean).join('\n')), c?.b && h('span', {}, $t`Herhalen vanaf ${c.b}`), i.note && h('span', { class: 'dr-note' }, i.note))),
				editing && h('div', { class: 'ttc-row dr-acts' }, small('↑', $t`${text} hoger`, () => change((x) => { x[n].items.splice(m - 1, 0, ...x[n].items.splice(m, 1)) }), m === 0), small('↓', $t`${text} lager`, () => change((x) => { x[n].items.splice(m + 1, 0, ...x[n].items.splice(m, 1)) }), m === blocks[n].items.length - 1), btn($t('Wijzigen'), async () => item(n, m))))
		}
		const draw = () => {
			let at = 0
			const total = blocks.reduce((s, x) => s + minutesOf(x), 0)
			box.replaceChildren(h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Voorbereiding')), h('div', { class: 'ttc-row dr-tools' }, blocks.length > 0 && !editing && btn(chrono.busy(t.id) ? $t('Terug naar de chrono') : $t('Starten met chrono'), async () => chrono.open(t.id, group(), told(), draw)), judging(), blocks.length > 0 && btn($t('Afdrukken'), async () => print()), p.write && blocks.length > 0 && !editing && btn($t('Bewerken'), async () => { editing = true; draw() }, 'primary'), editing && btn($t('Klaar'), async () => { editing = false; draw() }, 'primary'))),
				...(blocks.length ? [h('p', { class: 'ttc-small ' + (length && total > length ? 'ttc-late' : 'ttc-muted') }, $t`${total} minuten${length ? $t` van ${length}` : ''}. Alleen trainers zien dit.`), h('ol', { class: 'dr-blocks' }, blocks.map((x, n) => {
					const m = minutesOf(x), when = clock(t.data.start_time, at); at += m
					return h('li', {}, h('div', { class: 'ttc-row ttc-between' }, h('h4', {}, x.name), h('span', { class: 'ttc-muted' }, [when, m && $t`${m} min`].filter(Boolean).join(' · '))), x.info && h('p', { class: 'ttc-text ttc-muted ttc-small' }, x.info), h('ul', {}, x.items.map((i, y) => line(i, n, y))),
						editing && h('div', { class: 'ttc-row dr-acts' }, on() && btn($t('Oefening kiezen'), async () => choose(n)), btn($t('Vrije tekst'), async () => item(n, x.items.length)), btn($t('Deel wijzigen'), async () => block(n)), small('↑', $t`${x.name} hoger`, () => change((z) => { z.splice(n - 1, 0, ...z.splice(n, 1)) }), n === 0), small('↓', $t`${x.name} lager`, () => change((z) => { z.splice(n + 1, 0, ...z.splice(n, 1)) }), n === blocks.length - 1)))
				})), editing && h('div', { class: 'ttc-row dr-acts' }, btn($t('Deel toevoegen'), async () => block(blocks.length)), on() && btn($t('Voorstel volgens de spelers'), propose), btn($t('Beginnen van een voorbeeld'), from), btn($t('Bewaren als sjabloon'), async () => { const name = h('input', { maxlength: 80 }); ask($t('Bewaren als sjabloon'), h('label', {}, $t('Naam'), name), [[$t('Bewaren'), async () => { await api('POST', `drill/program/${t.id}/keep`, { name: name.value }); const now = await api('GET', 'part/training_group'); if (p.children.training_form) p.children.training_form.records = now.children.training_form.records; say($t('Bewaard als sjabloon.')) }, 'primary']]) }))]
					: [h('p', { class: 'ttc-muted' }, $t('Deze training is nog niet voorbereid.')), p.write && h('div', { class: 'ttc-row dr-acts' }, on() && btn($t('Voorstel volgens de spelers'), propose, 'primary'), btn($t('Beginnen van een voorbeeld'), async () => { editing = true; await from() }), btn($t('Leeg beginnen'), async () => { editing = true; block(0) }))]).filter(Boolean))
		}
		Promise.all([api('GET', 'drill/program/' + t.id), on() ? load() : null]).then(([got, x]) => { blocks = got.blocks; rev = got.rev; b = x; draw() }).catch((e) => box.replaceChildren(h('h3', {}, $t('Voorbereiding')), h('p', { class: 'ttc-note bad' }, e.message)))
		return box
	}
	return { views: { drill: { list: (p, refresh, redraw, notes) => page(p, refresh, notes) } }, preparation, advice: async (id) => rates.view(await api('GET', 'drill/player/' + id)) }
}
