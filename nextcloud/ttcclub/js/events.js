/* An event beside the bookkeeping and Bestanden: its budget against what was booked, its documents, and a new one like it. */
window.ttcEvents = (k) => {
	'use strict'
	const { h, api, btn, say, ask, editor, child, menu, show, by, today, go, euro, cents, download, start } = k
	const DATE = (d) => show({ type: 'date' }, d)
	const total = (list, f) => list.reduce((t, x) => t + f(x), 0)
	const worth = (l) => l.data.count * l.data.price_cents
	const KINDS = [['income', $t('Inkomsten'), 'inkomst'], ['expense', $t('Uitgaven'), 'uitgave']]
	const bookYear = (p, date) => { const m = p.children.fin_setting?.records[0]?.data.year_start_month || 7, [y, n] = date.split('-').map(Number); return { nr: n >= m ? y : y - 1, name: m === 1 ? (n) => String(n) : (n) => `${n}-${n + 1}` } }
	const linesOf = (p) => p.children.event_budget?.records || []
	/** What the events of one book year expect in a category. */
	const expected = (p, events, year, category) => { const those = new Set(events.filter((e) => bookYear(p, e.data.starts_on).nr === year).map((e) => e.id)); return linesOf(p).filter((l) => l.data.category === category && those.has(l.data.event)) }

	// --- the budget of one event ---
	/** p: the bookkeeping; e: the event; events: all of them; menu1: the dishes of the event */
	const budget = (p, e, events, menu1, refresh) => {
		const part = child(p, 'event_budget')
		if (!part) return null
		const write = part.write, lines = part.records.filter((l) => l.data.event === e.id).sort(by((l) => l.data.sort, (l) => l.data.name))
		const booked = [...(p.children.fin_entry?.records || []), ...(p.children.fin_move?.records || [])].filter((x) => x.data.event === e.id)
		if (!write && !lines.length && !booked.length) return null
		const cats = [...p.records].sort(by((c) => c.data.sort, (c) => c.data.name)), name = new Map(cats.map((c) => [c.id, c.data.name])), year = bookYear(p, e.data.starts_on)
		const catsOf = (kind) => cats.filter((c) => c.data.kind === kind).map((c) => [c.id, c.data.name])
		const edit = (l, kind) => editor(part, l, refresh, { title: l ? l.data.name : $t`Nieuwe ${KINDS.find((x) => x[0] === kind)[2]}`, refs: { category: catsOf(kind) }, hide: ['sort', 'kind'], set: { event: e.id, kind, sort: Math.max(0, ...lines.map((x) => x.data.sort || 0)) + 1 } })
		const block = ([kind, title]) => {
			const mine = lines.filter((l) => l.data.kind === kind), real = booked.filter((x) => x.data.kind === kind)
			const groups = [...new Set([...mine, ...real].map((x) => x.data.category || ''))].sort((a, b) => cats.findIndex((c) => c.id === a) - cats.findIndex((c) => c.id === b))
			const over = (a, b) => kind === 'expense' && b > a && a > 0
			return [h('tr', { class: 'ev-kind' }, h('th', { colspan: 5, scope: 'colgroup' }, title)),
				...groups.flatMap((c) => {
					const l = mine.filter((x) => (x.data.category || '') === c), a = total(l, worth), b = total(real.filter((x) => (x.data.category || '') === c), (x) => x.data.amount_cents)
					return [h('tr', { class: 'ev-cat' }, h('th', { scope: 'row' }, name.get(c) || $t('Zonder categorie')), h('td', { class: 'opt' }), h('td', { class: 'opt' }), h('td', { class: 'num' }, l.length ? euro(a) : '–'), h('td', { class: 'num' + (over(a, b) ? ' ttc-late' : '') }, b ? euro(b) : '–')),
						...l.map((x) => h('tr', {}, h('td', {}, write ? h('button', { type: 'button', class: 'ttc-plain', onclick: () => edit(x, kind) }, x.data.name) : x.data.name, x.data.count !== 1 && h('span', { class: 'ttc-phone ttc-muted ttc-small' }, `${x.data.count} × ${euro(x.data.price_cents)}`), x.data.note && h('span', { class: 'ttc-under ttc-muted ttc-small' }, x.data.note)), h('td', { class: 'num opt' }, x.data.count === 1 ? '' : `${x.data.count} ×`), h('td', { class: 'num opt' }, x.data.count === 1 ? '' : euro(x.data.price_cents)), h('td', { class: 'num' }, euro(worth(x))), h('td')))]
				}),
				!groups.length && h('tr', {}, h('td', { colspan: 5, class: 'ttc-muted' }, $t('Nog niets.'))),
				h('tr', { class: 'ttc-total' }, h('td', {}, $t`Totaal ${title.toLowerCase()}`), h('td', { class: 'opt' }), h('td', { class: 'opt' }), h('td', { class: 'num' }, euro(total(mine, worth))), h('td', { class: 'num' }, euro(total(real, (x) => x.data.amount_cents))))]
		}
		const sign = (x) => x.data.kind === 'income' ? 1 : -1, plan = total(lines, (l) => sign(l) * worth(l)), real = total(booked, (x) => sign(x) * x.data.amount_cents)
		// Dishes of the menu become lines: how many of each is asked.
		const fromMenu = () => {
			const free = menu1.filter((m) => m.data.active !== false && !lines.some((l) => l.data.kind === 'income' && l.data.name === m.data.name)), many = free.map(() => h('input', { type: 'number', min: 0, max: 100000, value: '' })), cat = h('select', {}, h('option', { value: '' }, '–'), catsOf('income').map(([id, n]) => h('option', { value: id }, n)))
			if (!free.length) return say($t('Alle gerechten staan al in de begroting.'))
			ask($t('Hoeveel verwacht je te verkopen?'), [h('div', { class: 'ttc-grid' }, free.map((m, n) => h('label', {}, `${m.data.name} (${euro(m.data.price_cents)})`, many[n])), h('label', { class: 'wide' }, $t('Categorie'), cat))], [[$t('Toevoegen'), async () => {
				let sort = Math.max(0, ...lines.map((x) => x.data.sort || 0))
				for (const [n, m] of free.entries()) if (Number(many[n].value) > 0) await api('POST', 'part/event_budget/record', { id: null, values: { event: e.id, kind: 'income', name: m.data.name, count: many[n].value, price_cents: String(m.data.price_cents), category: cat.value || null, sort: String(++sort) } })
				await refresh()
			}, 'primary']])
		}
		// The budget of the year is a number for each category. Nothing is replaced without a tick.
		const toYear = () => {
			const plans = p.children.fin_budget?.records || [], rows = [...new Set(lines.map((l) => l.data.category).filter(Boolean))].map((c) => {
				const old = plans.find((b) => b.data.category === c && b.data.year === year.nr), sum = total(expected(p, events, year.nr, c), worth)
				return { c, old, sum, tick: h('input', { type: 'checkbox', checked: !old, disabled: old?.data.amount_cents === sum }) }
			}), loose = lines.filter((l) => !l.data.category).length
			if (!rows.length) return say($t('Geef de regels eerst een categorie.'))
			ask($t`In de jaarbegroting ${year.name(year.nr)} zetten`, [h('p', {}, $t('Per categorie tellen alle evenementen van dat boekjaar mee. Alleen wat je aanvinkt, wordt vervangen.')),
				h('ul', { class: 'ev-ticks' }, rows.map((r) => h('li', {}, h('label', { class: 'inline' }, r.tick, h('span', {}, h('strong', {}, name.get(r.c) || '–'), h('span', { class: 'ttc-under ttc-muted ttc-small' }, r.old?.data.amount_cents === r.sum ? $t`Staat er al: ${euro(r.sum)}` : r.old ? $t`Nu ${euro(r.old.data.amount_cents)}, wordt ${euro(r.sum)}` : $t`Nog leeg, wordt ${euro(r.sum)}`)))))),
				loose > 0 && h('p', { class: 'ttc-note' }, $t`${loose} ${loose === 1 ? $t('regel heeft') : $t('regels hebben')} geen categorie en ${loose === 1 ? 'telt' : 'tellen'} niet mee.`)], [[$t('Overnemen'), async () => {
				const go1 = rows.filter((r) => r.tick.checked && !r.tick.disabled)
				for (const r of go1) await api('POST', 'part/fin_budget/record', { id: r.old?.id ?? null, values: { ...(r.old ? {} : { category: r.c, year: String(year.nr) }), amount_cents: String(r.sum) } })
				if (go1.length) say($t`De jaarbegroting ${year.name(year.nr)} is bijgewerkt.`)
				await refresh()
			}, 'primary']])
		}
		return h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Begroting')), write && h('div', { class: 'ttc-row' }, btn($t('Inkomst toevoegen'), async () => edit(null, 'income')), btn($t('Uitgave toevoegen'), async () => edit(null, 'expense')),
			menu($t('Meer'), menu1.length > 0 && btn($t('Gerechten van het menu'), async () => fromMenu()), lines.length > 0 && p.write && btn($t('In de jaarbegroting zetten'), async () => toYear()),
				btn($t('Voor Excel'), async () => download($t`begroting ${e.data.title}.csv`, [[$t('Soort'), $t('Categorie'), $t('Omschrijving'), $t('Aantal'), $t('Per stuk'), $t('Begroot'), $t('Werkelijk')], ...lines.map((l) => [l.data.kind === 'income' ? $t('Inkomst') : $t('Uitgave'), name.get(l.data.category), l.data.name, String(l.data.count), l.data.price_cents, worth(l), '']), ...booked.map((x) => [x.data.kind === 'income' ? $t('Inkomst') : $t('Uitgave'), name.get(x.data.category), x.data.description, '', '', '', x.data.amount_cents])]))))),
			h('div', { class: 'ttc-scroll' }, h('table', { class: 'ev-budget' }, h('thead', {}, h('tr', {}, h('th', {}, h('span', { class: 'ttc-hide' }, $t('Omschrijving'))), h('th', { class: 'num opt' }, $t('Aantal')), h('th', { class: 'num opt' }, $t('Per stuk')), h('th', { class: 'num' }, $t('Begroot')), h('th', { class: 'num' }, $t('Werkelijk')))),
				h('tbody', {}, KINDS.flatMap(block), h('tr', { class: 'ttc-total ev-result' }, h('td', {}, $t('Resultaat')), h('td', { class: 'opt' }), h('td', { class: 'opt' }), h('td', { class: 'num' }, euro(plan)), h('td', { class: 'num' }, euro(real)))))),
			h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, $t('Werkelijk komt uit het dagboek: elke boeking waar je dit evenement bij kiest.')))
	}
	/** On the page of the event itself; fetched apart, and only for who sees the bookkeeping. */
	const budgetHere = (vp, r, refresh) => {
		const box = h('div')
		if (!start().parts.some((x) => x.part === 'fin_category')) return null
		const draw = async () => {
			const p = await api('GET', 'part/fin_category')
			const c = budget(p, r, vp.records.filter((x) => !x.data.template), (vp.children.event_menu_item?.records || []).filter((x) => x.data.event === r.id), draw)
			c ? box.replaceChildren(c) : box.remove()
		}
		draw().catch(() => box.remove())
		return box
	}
	/** Beside a category in the year: what the events expect there, when that is something else than the budget. */
	const hint = (p, events, year, c, plan) => {
		const l = expected(p, events, year, c.id), sum = total(l, worth)
		return l.length > 0 && sum !== plan && h('span', { class: 'ttc-under ttc-muted ttc-small' }, $t`Evenementen verwachten ${euro(sum)}`)
	}

	// --- documents ---
	const link = (id) => OC.generateUrl('/f/' + id)
	/** Choose a folder of Nextcloud, or make one. done({folder, make}) */
	const chooser = (kind, title, name, done, from = 0) => {
		const box = h('div'), fresh = name === null ? null : h('input', { type: 'text', maxlength: 150, value: name })
		let here = { id: 0, path: '' }
		const open = async (id) => {
			here = await api('GET', `docs/${kind}/in/${id}`)
			box.replaceChildren(h('p', { class: 'ev-path' }, here.up !== null && btn($t('‹ Terug'), async () => open(here.up)), h('strong', {}, here.path || $t('Alle bestanden'))),
				here.folders.length ? h('ul', { class: 'ev-folders' }, here.folders.map((f) => h('li', {}, btn(f.name, async () => open(f.id))))) : h('p', { class: 'ttc-muted' }, $t('Hier staan geen mappen in.')))
		}
		ask(title, [box, fresh && h('label', {}, $t('Naam van een nieuwe map'), fresh)], [[$t('Deze map gebruiken'), async () => { if (!here.id) throw new Error($t('Open eerst een map.')); await done(here.id, '') }, 'primary'],
			fresh && [$t('Nieuwe map maken'), async () => { if (!here.id) throw new Error($t('Open eerst de map waar ze in moet.')); if (!fresh.value.trim()) throw new Error($t('Geef de nieuwe map een naam.')); await done(here.id, fresh.value) }]])
		open(from).catch(() => open(0)).catch((e) => box.replaceChildren(h('p', { class: 'ttc-error' }, e.message)))
	}
	const chooseTemplates = (kind, then) => chooser(kind, $t('Waar staan de sjablonen?'), null, async (id) => { await api('POST', `docs/${kind}/templates`, { folder: id }); say($t('De map met sjablonen is gekozen.')); await then() })
	const newDocument = async (kind, r, title, admin, refresh) => {
		const { templates } = await api('GET', `docs/${kind}/templates`)
		const groups = [...new Set(templates.map((t) => t.in))], bare = (n) => n.replace(/\.[^.]+$/, '')
		const pick = h('select', {}, h('option', { value: '' }, $t('Kies een sjabloon')), groups.map((g) => { const o = templates.filter((t) => t.in === g).map((t) => h('option', { value: String(t.id) }, bare(t.name))); return g ? h('optgroup', { label: g }, o) : o }))
		const name = h('input', { type: 'text', maxlength: 150 }), box = h('div', { class: 'ev-questions' })
		let fields = []
		pick.addEventListener('change', async () => {
			fields = []
			const t = templates.find((x) => String(x.id) === pick.value)
			if (!t) return box.replaceChildren()
			const what = bare(t.name).replace(/^[A-Z]-?\d+[\s_-]+/, ''), last = what.split(' ').at(-1)
			name.value = `${title.toLowerCase().startsWith(last.toLowerCase()) ? what.slice(0, -last.length).trim() : what} ${title}`.trim().slice(0, 150)
			box.replaceChildren(h('p', { class: 'ttc-muted' }, $t('Laden…')))
			try {
				const { questions } = await api('GET', `docs/${kind}/${r.id}/ask/${t.id}`)
				if (pick.value !== String(t.id)) return
				fields = questions.map((q) => h('textarea', { rows: 1, maxlength: 5000, value: q.value }))
				const known = questions.filter((q) => q.value).length
				box.replaceChildren(...(questions.length ? [h('p', { class: 'ttc-muted ttc-small' }, known ? $t`Club vulde al ${known} van de ${questions.length} antwoorden in. Kijk ze na.` : $t('Wat je leeg laat, kun je later in het document aanvullen.')), ...questions.map((q, n) => h('label', { class: q.value ? 'known' : null }, q.title, fields[n]))] : [h('p', { class: 'ttc-muted ttc-small' }, $t('Dit sjabloon heeft geen vragen. Je vult het in na het openen.'))]))
				for (const f of fields) { const fit = () => { f.style.height = 'auto'; f.style.height = Math.min(200, f.scrollHeight + 2) + 'px' }; f.addEventListener('input', fit); fit() }
			} catch (e) { box.replaceChildren(h('p', { class: 'ttc-error' }, e.message)) }
		})
		ask($t('Nieuw document'), [templates.length ? h('label', {}, $t('Sjabloon'), pick) : h('p', {}, $t('In de map met sjablonen staan geen documenten.')), templates.length > 0 && h('label', {}, $t('Naam van het document'), name), box], [templates.length > 0 && [$t('Document maken'), async () => {
			if (!pick.value) throw new Error($t('Kies een sjabloon.'))
			const made = await api('POST', `docs/${kind}/${r.id}/make`, { template: Number(pick.value), name: name.value, answers: fields.map((f) => f.value) })
			say($t`${made.name} staat in de map.`); await refresh()
		}, 'primary'], admin && [$t('Andere map met sjablonen'), async () => { chooseTemplates(kind, async () => {}) }]])
	}
	/** kind: event or meeting; fresh: name for a new folder */
	const documents = (kind, r, title, fresh, write) => {
		const box = h('div')
		const draw = async () => {
			const d = await api('GET', `docs/${kind}/${r.id}`), pick = async () => chooser(kind, $t('Waar staan de documenten?'), fresh, async (folder, make) => { await api('POST', `docs/${kind}/${r.id}/folder`, { folder, make }); await draw() })
			if (!write && !d.folder) return box.remove()
			const templates = d.templates ? btn($t('Nieuw document'), async () => newDocument(kind, r, title, d.admin, draw), 'primary') : d.admin && btn($t('Map met sjablonen kiezen'), async () => chooseTemplates(kind, draw))
			box.replaceChildren(h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Documenten')), d.folder && h('div', { class: 'ttc-row' }, write && d.folder.make && templates, menu($t('Meer'), h('a', { class: 'button', href: link(d.folder.id), target: '_blank', rel: 'noopener' }, $t('Openen in Bestanden')), write && btn($t('Andere map kiezen'), pick), write && btn($t('Map loskoppelen'), async () => { await api('POST', `docs/${kind}/${r.id}/folder`, { folder: 0 }); await draw() })))),
				d.folder ? [h('p', { class: 'ttc-muted ttc-small' }, d.folder.path), d.files.length ? h('ul', { class: 'ev-files' }, d.files.map((f) => h('li', {}, h('a', { href: link(f.id), target: '_blank', rel: 'noopener' }, f.folder ? `${f.name} (map)` : f.name), h('span', { class: 'ttc-muted ttc-small' }, new Intl.DateTimeFormat($loc, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(f.at)))))) : h('p', { class: 'ttc-muted' }, $t('De map is nog leeg.'))]
					: [h('p', { class: d.gone ? 'ttc-note' : 'ttc-muted' }, d.gone ? $t('De gekozen map is er niet meer, of je hebt er geen toegang toe.') : $t('Kies de map in Nextcloud waar de documenten staan. Daarna maak je er hier nieuwe uit de sjablonen van de club.')), btn($t('Map kiezen'), pick)]))
		}
		draw().catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		return box
	}

	// --- a new event like an old one ---
	const copy = (r) => {
		const title = h('input', { type: 'text', maxlength: 200, value: r.data.title.replace(/\s*\(?sjabloon\)?/i, '').replace(/\b20\d\d\b/, (y) => String(Number(y) + 1)) }), day = h('input', { type: 'date', value: '', min: today() })
		ask(r.data.template ? $t('Nieuw evenement uit dit sjabloon') : $t('Nieuw evenement zoals dit'), [h('p', {}, $t('Tijdsblokken, taken, draaiboek, menu en begroting komen mee, op de nieuwe datum. Helpers, bestellingen en boekingen niet.')), h('div', { class: 'ttc-grid' }, h('label', {}, $t('Titel'), title), h('label', {}, $t('Eerste dag'), day))], [[$t('Maken'), async () => {
			if (!day.value) throw new Error($t('Kies een datum.'))
			const got = await api('POST', `event/${r.id}/copy`, { title: title.value, starts_on: day.value })
			say(got.lost ? $t`Het evenement is gemaakt, maar ${got.lost} regels kwamen niet mee. Kijk het na.` : $t('Het nieuwe evenement staat klaar.'))
			go('volunteer_event/' + got.id)
		}, 'primary']])
	}
	return { budget, budgetHere, hint, linesOf, worth, documents, copy, bookYear }
}
