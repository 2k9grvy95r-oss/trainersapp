/* The Club app: plain JavaScript, no build step. Text always goes in as text, never as HTML. */
(() => {
	'use strict'
	const base = OC.generateUrl('/apps/ttcclub')
	const main = document.getElementById('ttc-main')
	const nav = document.getElementById('ttc-nav')
	let start = { parts: [], admin: false }

	// --- helpers ---
	const h = (tag, props = {}, ...kids) => {
		const el = document.createElement(tag)
		for (const [k, v] of Object.entries(props)) {
			if (v === null || v === undefined || v === false) continue
			if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
			else if (k === 'class') el.className = v
			else if (k === 'value') el.value = v
			else if (v === true) el.setAttribute(k, '')
			else el.setAttribute(k, v)
		}
		el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false))
		return el
	}
	const api = async (method, path, body) => {
		let res
		try {
			res = await fetch(base + '/api/' + path, {
				method,
				headers: { requesttoken: OC.requestToken, 'Content-Type': 'application/json', Accept: 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body),
			})
		} catch {
			throw new Error('Geen verbinding. Probeer opnieuw.')
		}
		const json = await res.json().catch(() => null)
		if (!res.ok || !json) throw new Error(json?.error || 'Dat lukte niet. Probeer opnieuw.')
		return json
	}
	const when = (ms) => ms ? new Intl.DateTimeFormat('nl-BE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : 'nog niet'
	const euro = (c) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(c / 100)
	const cents = (text, label) => {
		const m = text.trim().replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
		if (m === '') return ''
		if (!/^\d+(\.\d{1,2})?$/.test(m)) throw new Error(`${label} is geen geldig bedrag.`)
		return String(Math.round(Number(m) * 100))
	}
	const show = (f, v) => {
		if (v === null || v === undefined || v === '') return '–'
		if (!f) return String(v)
		if (f.type === 'money') return euro(v)
		if (f.type === 'bool') return v ? 'Ja' : 'Nee'
		if (f.type === 'ref') return 'gekoppeld'
		if (f.type === 'date') return new Intl.DateTimeFormat('nl-BE', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(v + 'T00:00:00Z'))
		if (f.type === 'choice') return (f.options.find((o) => o[0] === v) || [v, v])[1]
		return String(v)
	}
	const short = (f, v) => { const t = show(f, v); return t.length > 160 ? t.slice(0, 160) + '…' : t }
	const by = (...keys) => (a, b) => { for (const k of keys) { const x = String(k(a) ?? '\uffff').localeCompare(String(k(b) ?? '\uffff'), 'nl', { numeric: true }); if (x) return x } return 0 }
	const fieldOf = (p, name) => p.fields.find((f) => f.name === name)
	const val = (p, r, name) => show(fieldOf(p, name), r.data[name])
	const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' }).format(new Date())
	const season = () => { const [y, m] = today().split('-').map(Number); const s = m >= 7 ? y : y - 1; return `${s}-${s + 1}` }
	const link = (f, v) => f?.format === 'url' && /^https?:\/\//.test(v ?? '') ? h('a', { href: v, target: '_blank', rel: 'noopener noreferrer' }, v)
		: f?.format === 'email' && v ? h('a', { href: 'mailto:' + v }, v) : show(f, v)
	const STATUS = {
		ok: ['ok', 'In orde'], new: ['wait', 'Nog niet gestart'], waiting: ['wait', 'Wacht op synchronisatie'], offline: ['wait', 'App niet bereikbaar'],
		broken: ['bad', 'Gepauzeerd'], changed: ['bad', 'Gepauzeerd'], reset: ['bad', 'Gepauzeerd'], key: ['bad', 'Sleutel geweigerd'], request: ['bad', 'Fout'],
	}
	const tag = (s) => { const [c, t] = STATUS[s] || ['', s]; return h('span', { class: 'ttc-tag ' + c }, t) }
	const run = (button, f) => async (e) => {
		e?.preventDefault()
		button.disabled = true
		try { await f() } catch (err) { OC.Notification.showTemporary(err.message, { type: 'error' }) } finally { button.disabled = false }
	}
	const btn = (text, f, cls = '') => { const b = h('button', { type: 'button', class: cls }, text); b.addEventListener('click', run(b, f)); return b }

	// --- navigation ---
	const go = (hash) => { location.hash = hash }
	const page = () => location.hash.slice(1).split('/')[0]
	const sub = () => location.hash.slice(1).split('/')[1] || null
	const drawNav = () => {
		const here = page()
		const item = (hash, text) => h('a', { href: '#' + hash, 'aria-current': here === hash ? 'page' : null }, text)
		const items = [...start.parts.map((p) => item(p.part, p.label)), ...(start.admin ? [item('koppeling', 'Koppeling')] : [])]
		nav.replaceChildren(...(items.length > 1 ? items : []))
	}

	// --- points of attention ---
	const issueCard = (i, field, refresh) => {
		const settle = (take) => async () => { await api('POST', 'issue/' + i.id, { take }); await refresh() }
		const name = i.title || 'Zonder naam'
		const label = field?.label || i.field
		let text, buttons
		if (i.kind === 'decide') {
			text = `${label} is aan beide kanten gewijzigd. Zolang niemand kiest, houdt elke kant zijn eigen bedrag.`
			buttons = [btn(`Nextcloud: ${short(field, i.cloud)}`, settle('cloud')), btn(`App: ${short(field, i.app)}`, settle('app'))]
		} else if (i.kind === 'double') {
			const other = i.winner === 'cloud' ? 'app' : 'cloud'
			text = `${label} is aan beide kanten gewijzigd. De laatste wijziging telt: ${short(field, i[i.winner])} (uit ${i.winner === 'cloud' ? 'Nextcloud' : 'de app'}).`
			buttons = [btn('In orde', settle('keep')), btn(`Toch ${short(field, i[other])} nemen`, settle(other))]
		} else if (i.kind === 'refused') {
			text = `De app aanvaardt deze wijziging niet (${i.cloud}). Pas ze hier aan, dan wordt ze opnieuw verstuurd.`
			buttons = [btn('Gezien', settle('keep'))]
		} else {
			text = i.winner === 'cloud' ? 'Gewist in de app, maar hier intussen gewijzigd. Het is daarom bewaard.' : 'Hier gewist, maar in de app intussen gewijzigd. Het is daarom teruggezet.'
			buttons = [btn('In orde', settle('keep'))]
		}
		return h('div', { class: 'ttc-issue' }, h('strong', {}, name), h('p', {}, text), h('p', { class: 'ttc-muted ttc-small' }, when(i.created_at)), h('div', { class: 'ttc-choices' }, buttons))
	}

	// --- one part ---
	// opt: set = values that are given and not asked, hide = fields not asked, deleted = after deleting
	const editor = (p, r, done, opt = {}) => {
		const inputs = {}
		const asked = p.fields.filter((f) => (f.type !== 'ref' || opt.refs?.[f.name]) && !f.readonly && !(opt.hide || []).includes(f.name) && !(f.name in (opt.set || {})))
		const field = (f) => {
			const v = r ? r.data[f.name] : opt.start?.[f.name] ?? f.default ?? (f.type === 'choice' && f.required ? f.options[0]?.[0] : null)
			let el
			if (f.type === 'ref') {
				el = h('select', {}, h('option', { value: '' }, '–'), opt.refs[f.name].map(([id, name]) => h('option', { value: id }, name)))
				el.value = v ?? ''
			} else if (f.type === 'choice') {
				el = h('select', {}, !f.required && h('option', { value: '' }, '–'), f.options.map((o) => h('option', { value: o[0] }, o[1])))
				el.value = v ?? ''
			} else if (f.type === 'bool') {
				el = h('input', { type: 'checkbox', checked: !!v })
			} else if (f.long) {
				el = h('textarea', { rows: f.max > 6000 ? 8 : 3, maxlength: f.max, value: v ?? '' })
			} else if (f.type === 'money') {
				el = h('input', { inputmode: 'decimal', placeholder: '0,00', value: v === null || v === undefined ? '' : (v / 100).toFixed(2).replace('.', ',') })
			} else {
				el = h('input', { type: { int: 'number', date: 'date', time: 'time' }[f.type] || f.format || 'text', min: f.min, max: f.type === 'int' ? f.max : null, maxlength: f.type === 'text' ? f.max : null, placeholder: f.format === 'url' ? 'https://' : null, required: f.required, value: v ?? '' })
			}
			el.disabled = !p.write || !!(r && f.unless && r.data[f.unless])
			inputs[f.name] = el
			return f.type === 'bool' ? h('label', { class: 'inline wide' }, el, f.label) : h('label', { class: f.long || f === asked[0] ? 'wide' : null }, f.label + (f.required ? ' *' : ''), el)
		}
		const error = h('p', { class: 'ttc-error', role: 'alert' })
		const save = h('button', { type: 'submit', class: 'primary' }, 'Bewaren')
		const form = h('form', {},
			h('h3', {}, r ? show(asked[0], r.data[asked[0].name]) : opt.title || 'Nieuw'),
			h('div', { class: 'ttc-grid' }, asked.map(field)),
			r && p.keep && r.data[p.keep] && h('p', { class: 'ttc-note' }, 'Automatisch geboekt in de app. Datum, omschrijving en bedrag wijzig je daar.'),
			r && h('p', { class: 'ttc-muted ttc-small' }, `Laatst gewijzigd door ${r.changed_by || 'onbekend'}, ${when(r.changed_at)}`),
			error,
			h('div', { class: 'ttc-row ttc-between' },
				h('div', { class: 'ttc-row' }, p.write && save, h('button', { type: 'button', onclick: () => dialog.close() }, p.write ? 'Annuleren' : 'Sluiten')),
				r && p.write && !p.nodelete && !(p.keep && r.data[p.keep]) && btn('Wissen', async () => { await api('POST', `part/${p.part}/record/${r.id}/delete`); dialog.close(); await (opt.deleted || done)() }, 'error')))
		form.addEventListener('submit', async (e) => {
			e.preventDefault()
			error.textContent = ''
			save.disabled = true
			try {
				const values = r ? {} : { ...opt.set }
				for (const f of asked) {
					if (inputs[f.name].disabled) continue
					const was = r ? r.data[f.name] : null
					if (f.type === 'bool') {
						if (inputs[f.name].checked !== was) values[f.name] = inputs[f.name].checked
						continue
					}
					let v = inputs[f.name].value.trim()
					if (f.type === 'money' && v !== '') {
						v = cents(v, f.label)
					}
					if (v !== String(was ?? '')) values[f.name] = v
				}
				if (!r || Object.keys(values).length) await api('POST', `part/${p.part}/record`, { id: r?.id ?? null, values })
				dialog.close()
				await done()
			} catch (err) { error.textContent = err.message }
			save.disabled = false
		})
		const dialog = h('dialog', { 'aria-label': r ? 'Wijzigen' : 'Nieuw' }, form)
		dialog.addEventListener('close', () => dialog.remove())
		main.append(dialog)
		dialog.showModal()
	}
	const onTheWay = (r) => r.waiting && h('span', { class: 'ttc-tag wait', title: 'Nog niet in de app' }, 'onderweg')
	const child = (p, name) => { const c = p.children[name]; return c && { ...c, write: p.write && !c.readonly } }

	// --- how each part looks ---
	// columns: name of a field or [title, r => what to show, class]; sort: compares two records;
	// open: 'page' = its own page, else the form; form: extra for the form; filter: [label, r => hide it].
	const VIEWS = {
		material: { columns: ['name', 'category', 'quantity', 'location', 'bought_on', 'value_cents', 'condition'], sort: by((r) => r.data.category, (r) => r.data.name) },
		sponsor: {
			add: 'Sponsor toevoegen', open: 'page', sort: by((r) => (r.data.active ? 0 : 1), (r) => r.data.name),
			columns: (p) => ['name', 'contact', 'phone', [`Afspraak ${season()}`, (r) => deals(p, r).filter((d) => d.data.season === season() && d.data.status !== 'cancelled')
				.map((d) => h('div', {}, val(child(p, 'sponsor_deal'), d, 'amount_cents'), ' ', h('span', { class: 'ttc-muted ttc-small' }, val(child(p, 'sponsor_deal'), d, 'status'))))], 'active'],
			filter: ['Ook niet-actieve tonen', (r) => !r.data.active],
			sum: (p) => {
				const all = (p.children.sponsor_deal?.records || []).filter((d) => d.data.season === season() && d.data.status !== 'cancelled')
				const total = (l) => euro(l.reduce((t, d) => t + (d.data.amount_cents || 0), 0))
				return `Seizoen ${season()}: ${total(all)} afgesproken of voorgesteld, ${total(all.filter((d) => d.data.status === 'paid'))} betaald`
			},
			page: (p, r, refresh) => {
				const c = child(p, 'sponsor_deal')
				const list = deals(p, r)
				return [facts(p, r, ['contact', 'email', 'phone', 'website', 'active', 'note']),
					c && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Afspraken per seizoen'),
						p.write && btn('Afspraak toevoegen', async () => editor(c, null, refresh, { title: 'Nieuwe afspraak', set: { sponsor: r.id }, start: { season: season() } }))),
						table(c, list, ['season', 'amount_cents', 'status', 'in_kind', 'return_service', ['Contract', (d) => d.data.contract_url ? h('a', { href: d.data.contract_url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, 'Openen') : '–']],
							(d) => editor(c, d, refresh), 'Nog geen afspraken.'))]
			},
		},
		board_meeting: {
			add: 'Vergadering toevoegen', open: 'page', sort: by((r) => -Number((r.data.meeting_date || '').replace(/-/g, '')) + 99999999),
			columns: ['title', 'meeting_date', 'start_time', 'location', 'kind', ['Verslag', (r) => r.data.minutes_approved ? 'Goedgekeurd' : 'Open']],
			hideNew: ['notes', 'minutes_approved'],
			page: (p, r, refresh) => {
				const points = child(p, 'board_agenda_item')
				const there = child(p, 'board_attendance')
				const agenda = points ? points.records.filter((x) => x.data.meeting === r.id).sort((a, b) => a.data.sort - b.data.sort) : []
				const people = there ? fieldOf(there, 'person').options : []
				const known = new Map(there ? there.records.filter((x) => x.data.meeting === r.id).map((x) => [x.data.person, x]) : [])
				const presence = (id, name) => {
					const now = known.get(id)
					const s = h('select', { 'aria-label': name, disabled: !p.write }, h('option', { value: '' }, '–'), fieldOf(there, 'status').options.map((o) => h('option', { value: o[0] }, o[1])))
					s.value = now?.data.status || ''
					s.addEventListener('change', run(s, async () => {
						if (s.value === '') { if (now) await api('POST', `part/board_attendance/record/${now.id}/delete`) } else await api('POST', 'part/board_attendance/record', { id: now?.id ?? null, values: { meeting: r.id, person: id, status: s.value } })
						await refresh()
					}))
					return [h('span', {}, name), s]
				}
				const actions = h('section', { class: 'ttc-card' })
				if (start.parts.some((x) => x.part === 'board_action')) {
					const draw = async () => {
						const a = await api('GET', 'part/board_action')
						actions.replaceChildren(h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Acties uit deze vergadering'), a.write && btn('Actie toevoegen', async () => editor(a, null, again, { title: 'Nieuwe actie', set: { meeting: r.id } }))),
							table(a, a.records.filter((x) => x.data.meeting === r.id).sort(VIEWS.board_action.sort), VIEWS.board_action.columns, (x) => editor(a, x, again), 'Nog geen acties.'))
					}
					const again = async () => { await draw(); api('POST', 'part/board_action/sync').then(draw).catch(() => {}) }
					draw().catch(() => actions.remove())
				}
				return [facts(p, r, ['meeting_date', 'start_time', 'location', 'kind', 'minutes_approved']),
					points && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Dagorde en beslissingen'),
						p.write && btn('Agendapunt toevoegen', async () => editor(points, null, refresh, { title: 'Nieuw agendapunt', set: { meeting: r.id, sort: Math.max(0, ...agenda.map((x) => x.data.sort)) + 1 } }))),
						agenda.length ? h('ol', { class: 'ttc-agenda' }, agenda.map((x, n) => h('li', {}, h('button', { type: 'button', onclick: () => editor(points, x, refresh, { hide: ['sort'] }) },
							h('span', {}, h('strong', {}, `${n + 1}. ${x.data.title}`), x.data.presenter && h('span', { class: 'ttc-muted ttc-small' }, ` · ${x.data.presenter}`), ' ', onTheWay(x)),
							h('span', { class: 'ttc-text' + (x.data.decision ? '' : ' ttc-muted') }, x.data.decision || (p.write ? 'Beslissing toevoegen' : 'Nog geen beslissing')))))) : h('p', { class: 'ttc-muted' }, 'Nog geen agendapunten.')),
					there && h('section', { class: 'ttc-card' }, h('h3', {}, 'Aanwezigheid'), people.length
						? h('div', { class: 'ttc-access' }, people.filter(([id, name]) => known.has(id) || !/\(niet meer/.test(name)).map(([id, name]) => presence(id, name)))
						: h('p', { class: 'ttc-muted' }, 'Geef de bestuursleden eerst hun functie in de app. Dan staan ze hier.')),
					actions,
					h('section', { class: 'ttc-card' }, h('h3', {}, 'Algemeen verslag'), h('p', { class: 'ttc-text' + (r.data.notes ? '' : ' ttc-muted') }, r.data.notes || 'Nog geen verslag.'))]
			},
		},
		board_action: {
			add: 'Actie toevoegen', sort: by((r) => ({ open: 0, busy: 0, done: 1 })[r.data.status], (r) => r.data.due_date, (r) => r.data.title),
			columns: ['title', ['Wie', (r) => r.data.owner || '–'], ['Tegen', (r) => {
				const f = { type: 'date' }
				return r.data.due_date && r.data.due_date < today() && r.data.status !== 'done' ? h('span', { class: 'ttc-late' }, show(f, r.data.due_date) + ' (te laat)') : show(f, r.data.due_date)
			}], 'status'],
			filter: ['Ook afgewerkte tonen', (r) => r.data.status === 'done'],
		},
		club_activity: {
			add: 'Activiteit toevoegen', sort: by((r) => r.data.starts_on, (r) => r.data.title),
			columns: ['title', ['Wanneer', (r) => show({ type: 'date' }, r.data.starts_on) + (r.data.every_weeks ? (r.data.every_weeks === 1 ? ', elke week' : `, om de ${r.data.every_weeks} weken`) + (r.data.ends_on ? ' tot ' + show({ type: 'date' }, r.data.ends_on) : '') : '')],
				['Uur', (r) => [r.data.start_time, r.data.end_time].filter(Boolean).join('–') || '–'], 'location', ['Openbaar', (r) => r.data.public ? 'Ja' : 'Nee']],
			filter: ['Ook voorbije tonen', (r) => (r.data.every_weeks ? r.data.ends_on ?? '9999' : r.data.ends_on ?? r.data.starts_on) < today()],
		},
		volunteer_event: {
			add: 'Evenement toevoegen', open: 'page', sort: by((r) => (r.data.template ? 1 : 0), (r) => r.data.starts_on), hideNew: ['eval_strengths', 'eval_improvements'],
			columns: (p) => ['title', ['Wanneer', (r) => r.data.template ? 'Sjabloon' : period(r)], ['Helpers', (r) => { const c = helpers(p, r); return c.needed ? `${c.filled} van ${c.needed}` : '–' }], ['Inschrijven', (r) => r.data.registration_open ? 'Open' : 'Gesloten']],
			filter: ['Ook voorbije en sjablonen tonen', (r) => r.data.template || (r.data.ends_on ?? r.data.starts_on) < today()],
			page: (p, r, refresh) => {
				const of = (name) => (p.children[name]?.records || []).filter((x) => x.data.event === r.id)
				const slot = child(p, 'volunteer_slot'), task = child(p, 'volunteer_task'), need = child(p, 'volunteer_need'), todo = child(p, 'volunteer_todo'), menu = child(p, 'event_menu_item'), shift = child(p, 'event_order_shift')
				const slots = of('volunteer_slot').sort(by((x) => x.data.day, (x) => x.data.starts_at))
				const tasks = of('volunteer_task').sort((a, b) => a.data.sort - b.data.sort)
				const count = helpers(p, r)
				const day = (d) => new Intl.DateTimeFormat('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
				const cell = (s, t) => {
					const n = of('volunteer_need').find((x) => x.data.slot === s.id && x.data.task === t.id)
					const who = of('volunteer_signup').filter((x) => x.data.slot === s.id && x.data.task === t.id)
					const input = h('input', { type: 'number', min: 0, max: 99, value: n ? String(n.data.needed) : '', disabled: !p.write, 'aria-label': `Aantal helpers: ${t.data.name}, ${day(s.data.day)} ${s.data.starts_at}` })
					input.addEventListener('change', run(input, async () => {
						const v = Number(input.value || 0)
						if (v > 0) await api('POST', 'part/volunteer_need/record', { id: n?.id ?? null, values: { event: r.id, slot: s.id, task: t.id, needed: String(v) } })
						else if (n) await api('POST', `part/volunteer_need/record/${n.id}/delete`)
						await refresh()
					}))
					return h('td', {}, h('div', { class: 'ttc-need' }, input, n && h('span', { class: 'ttc-tag ' + (who.length >= n.data.needed ? 'ok' : 'wait') }, `${who.length} van ${n.data.needed}`)),
						who.map((x) => h('div', { class: 'ttc-small' }, x.data.name + (x.data.guest ? ' (gast)' : ''))))
				}
				const late = (x) => x.data.status !== 'done' && due(r, x) < today() && !r.data.template
				return [facts(p, r, ['starts_on', 'ends_on', 'manager', 'registration_open', 'details']),
					slot && task && need && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Helpers' + (count.needed ? `: ${count.filled} van ${count.needed} plaatsen ingevuld` : '')),
						p.write && h('div', { class: 'ttc-row' }, btn('Tijdsblok toevoegen', async () => editor(slot, null, refresh, { title: 'Nieuw tijdsblok', set: { event: r.id }, start: { day: r.data.starts_on } })),
							btn('Taak toevoegen', async () => editor(task, null, refresh, { title: 'Nieuwe taak', set: { event: r.id, sort: Math.max(0, ...tasks.map((x) => x.data.sort)) + 1 } })))),
						slots.length || tasks.length ? h('div', { class: 'ttc-scroll' }, h('table', { class: 'ttc-roster' },
							h('thead', {}, h('tr', {}, h('th', {}, 'Tijdsblok'), tasks.map((t) => h('th', {}, h('button', { type: 'button', class: 'ttc-plain', onclick: () => editor(task, t, refresh, { hide: ['sort'] }) }, t.data.name))))),
							h('tbody', {}, slots.map((s) => h('tr', {}, h('th', { scope: 'row' }, h('button', { type: 'button', class: 'ttc-plain', onclick: () => editor(slot, s, refresh) }, day(s.data.day), h('br'), `${s.data.starts_at}–${s.data.ends_at}`)), tasks.map((t) => cell(s, t)))))))
							: h('p', { class: 'ttc-muted' }, 'Voeg eerst een tijdsblok en een taak toe.'),
						h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, 'Vul per vakje in hoeveel helpers je nodig hebt. Helpers inschrijven en oproepen versturen doe je in de app.')),
					todo && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Draaiboek'), p.write && btn('Punt toevoegen', async () => editor(todo, null, refresh, { title: 'Nieuw punt in het draaiboek', set: { event: r.id } }))),
						table(todo, of('volunteer_todo').sort(by((x) => due(r, x), (x) => x.data.title)), ['title', ['Tegen', (x) => h('span', { class: late(x) ? 'ttc-late' : null }, show({ type: 'date' }, due(r, x)) + (late(x) ? ' (te laat)' : ''))], ['Wie', (x) => x.data.owner || '–'], 'status', 'note'],
							(x) => editor(todo, x, refresh), 'Nog geen punten.')),
					menu && shift && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Menu voor bestellingen'),
						p.write && h('div', { class: 'ttc-row' }, btn('Gerecht toevoegen', async () => editor(menu, null, refresh, { title: 'Nieuw gerecht', set: { event: r.id }, hide: ['sort'] })), btn('Shift toevoegen', async () => editor(shift, null, refresh, { title: 'Nieuwe maaltijdshift', set: { event: r.id }, hide: ['sort'] })))),
						table(menu, of('event_menu_item').sort((a, b) => a.data.sort - b.data.sort || a.data.name.localeCompare(b.data.name, 'nl')), ['name', 'price_cents', 'active'], (x) => editor(menu, x, refresh, { hide: ['sort'] }), 'Nog geen gerechten.'),
						of('event_order_shift').length > 0 && h('div', { class: 'ttc-row', style: 'margin-top:12px' }, h('span', { class: 'ttc-muted' }, 'Shiften:'), of('event_order_shift').sort((a, b) => a.data.sort - b.data.sort).map((x) => btn(x.data.label, async () => editor(shift, x, refresh, { hide: ['sort'] })))),
						h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, 'Bestellingen openen of sluiten en een gerecht of shift wissen doe je in de app.')),
					h('section', { class: 'ttc-card' }, h('h3', {}, 'Evaluatie'), h('dl', { class: 'ttc-facts ttc-wide' }, ['eval_strengths', 'eval_improvements', 'prev_strengths', 'prev_improvements'].map((n) => fieldOf(p, n))
						.filter((f) => f && (r.data[f.name] || !f.readonly)).map((f) => h('div', {}, h('dt', {}, f.label), h('dd', { class: 'ttc-text' }, show(f, r.data[f.name]))))))]
			},
		},
		event_order: {
			sort: by((r) => r.data.event_title, (r) => r.data.shift, (r) => r.data.name),
			columns: ['name', 'event_title', 'shift', ['Bestelling', (r) => h('span', { class: 'ttc-text' }, r.data.items || '–')], 'total_cents', 'status', 'note'],
			filter: ['Ook geannuleerde tonen', (r) => r.data.status === 'cancelled'],
			sum: (p) => {
				const real = p.records.filter((r) => r.data.status !== 'cancelled')
				const total = (f) => euro(real.reduce((t, r) => t + (f(r.data) || 0), 0))
				return `${real.length} bestellingen: ${total((d) => d.total_cents)} samen, ${total((d) => Math.max(0, d.total_cents - d.paid_cents))} nog te betalen`
			},
		},
		fin_category: { list: (p, refresh, redraw) => books(p, refresh, redraw) },
		board_calendar_item: { add: 'Taak toevoegen', columns: ['month', 'title', 'owner'], sort: by((r) => r.data.month, (r) => r.data.title) },
	}
	const deals = (p, r) => (p.children.sponsor_deal?.records || []).filter((d) => d.data.sponsor === r.id).sort((a, b) => b.data.season.localeCompare(a.data.season))
	const period = (r) => show({ type: 'date' }, r.data.starts_on) + (r.data.ends_on && r.data.ends_on !== r.data.starts_on ? ' tot ' + show({ type: 'date' }, r.data.ends_on) : '')
	const due = (r, x) => { const d = new Date(r.data.starts_on + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - x.data.days_before); return d.toISOString().slice(0, 10) }
	// Places that are needed, and how many of those have someone (a helper too many fills no other place).
	const helpers = (p, r) => {
		const out = { needed: 0, filled: 0 }
		for (const n of p.children.volunteer_need?.records || []) {
			if (n.data.event !== r.id) continue
			out.needed += n.data.needed
			out.filled += Math.min(n.data.needed, (p.children.volunteer_signup?.records || []).filter((x) => x.data.slot === n.data.slot && x.data.task === n.data.task).length)
		}
		return out
	}
	// --- bookkeeping: one book year, with the budget, the journal, expense notes and till counts ---
	let bookYear = null
	let events = null
	const books = (p, refresh, redraw) => {
		const kid = (name) => p.children[name]?.records || []
		const setting = kid('fin_setting')[0]?.data
		const month = setting?.year_start_month || 7
		const [y, m] = today().split('-').map(Number)
		const year = bookYear ?? (m >= month ? y : y - 1)
		const from = `${year}-${String(month).padStart(2, '0')}-01`
		const until = `${year + 1}-${String(month).padStart(2, '0')}-01`
		const name = (n) => month === 1 ? String(n) : `${n}-${n + 1}`
		const entry = child(p, 'fin_entry'), budget = child(p, 'fin_budget'), claim = child(p, 'expense_claim'), till = child(p, 'till_count')
		if (!entry || !budget) return []
		// Which events there are, for who may see them.
		if (events === null) {
			events = []
			if (start.parts.some((x) => x.part === 'volunteer_event')) api('GET', 'part/volunteer_event').then((d) => { events = d.records.filter((r) => !r.data.template).sort((a, b) => b.data.starts_on.localeCompare(a.data.starts_on)); if (!main.querySelector('dialog')) redraw() }).catch(() => {})
		}
		const cats = [...p.records].sort(by((r) => (r.data.kind === 'income' ? 0 : 1), (r) => String(r.data.sort).padStart(6, '0'), (r) => r.data.name))
		const refs = { category: cats.map((c) => [c.id, `${val(p, c, 'kind')}: ${c.data.name}`]), ...(events.length ? { event: events.map((e) => [e.id, e.data.title]) } : {}) }
		const signed = (e) => (e.data.kind === 'income' ? 1 : -1) * e.data.amount_cents
		const inYear = kid('fin_entry').filter((e) => e.data.entry_date >= from && e.data.entry_date < until)
		const total = (list, f) => list.reduce((t, x) => t + f(x), 0)
		const balance = (account, open) => (setting?.[open] || 0) + total(kid('fin_entry').filter((e) => e.data.account === account), signed)
		const known = new Map(cats.map((c) => [c.id, c.data.name]))
		const spent = (id) => total(inYear.filter((e) => e.data.category === id), (e) => e.data.amount_cents)
		const loose = (kind) => total(inYear.filter((e) => e.data.kind === kind && !known.has(e.data.category)), (e) => e.data.amount_cents)
		const all = (kind) => total(cats.filter((c) => c.data.kind === kind), (c) => spent(c.id)) + loose(kind)
		const plan = (c) => kid('fin_budget').find((b) => b.data.category === c.id && b.data.year === year)
		const amount = (c) => {
			const b = plan(c)
			if (!p.write) return b ? euro(b.data.amount_cents) : '–'
			const input = h('input', { inputmode: 'decimal', value: b ? (b.data.amount_cents / 100).toFixed(2).replace('.', ',') : '', placeholder: '–', 'aria-label': `Begroot: ${c.data.name}` })
			input.addEventListener('change', run(input, async () => {
				const v = cents(input.value, 'Begroot')
				if (v !== '') await api('POST', 'part/fin_budget/record', { id: b?.id ?? null, values: { ...(b ? {} : { category: c.id, year: String(year) }), amount_cents: v } })
				else if (b) await api('POST', `part/fin_budget/record/${b.id}/delete`)
				await refresh()
			}))
			return h('span', { class: 'ttc-amount' }, input)
		}
		const side = (kind, title) => h('section', { class: 'ttc-card' }, h('h3', {}, title), h('table', {},
			h('thead', {}, h('tr', {}, h('th', {}, 'Categorie'), h('th', { class: 'num' }, 'Begroot'), h('th', { class: 'num' }, 'Werkelijk'))),
			h('tbody', {}, cats.filter((c) => c.data.kind === kind).map((c) => h('tr', {}, h('td', {}, h('button', { type: 'button', class: 'ttc-plain', onclick: () => editor(p, c, refresh) }, c.data.name), ' ', onTheWay(c)), h('td', { class: 'num' }, amount(c)),
				h('td', { class: 'num' + (kind === 'expense' && plan(c) && spent(c.id) > plan(c).data.amount_cents ? ' ttc-late' : '') }, euro(spent(c.id))))),
				loose(kind) > 0 && h('tr', {}, h('td', { class: 'ttc-muted' }, 'Zonder categorie'), h('td'), h('td', { class: 'num' }, euro(loose(kind)))),
				h('tr', { class: 'ttc-total' }, h('td', {}, 'Totaal'), h('td', { class: 'num' }, euro(total(cats.filter((c) => c.data.kind === kind), (c) => plan(c)?.data.amount_cents || 0))), h('td', { class: 'num' }, euro(all(kind)))))))
		const list = h('div')
		const eventOf = (e) => events.find((x) => x.id === e.data.event)?.data.title
		const fill = () => {
			const q = search.toLowerCase()
			const text = (e) => [e.data.description, known.get(e.data.category), eventOf(e), euro(e.data.amount_cents), show({ type: 'date' }, e.data.entry_date)].join(' ').toLowerCase()
			list.replaceChildren(table(entry, inYear.filter((e) => !q || text(e).includes(q)).sort((a, b) => b.data.entry_date.localeCompare(a.data.entry_date) || b.changed_at - a.changed_at),
				[['Omschrijving', (e) => [e.data.description, h('span', { class: 'ttc-phone ttc-muted ttc-small' }, val(entry, e, 'entry_date'))]], ['Datum', (e) => val(entry, e, 'entry_date'), 'opt'], ['Categorie', (e) => [known.get(e.data.category) || '–', eventOf(e) && h('div', { class: 'ttc-muted ttc-small' }, eventOf(e))], 'opt'], ['Rekening', (e) => val(entry, e, 'account'), 'opt'], ['Bedrag', (e) => (e.data.kind === 'income' ? '+ ' : '− ') + euro(e.data.amount_cents), 'num']],
				(e) => editor(entry, e, refresh, { refs }), q ? 'Niets gevonden.' : 'Nog geen boekingen in dit boekjaar.'))
		}
		fill()
		const turn = (n) => btn(n < year ? `← ${name(n)}` : `${name(n)} →`, async () => { bookYear = n; redraw() })
		const fact = (label, v) => h('div', {}, h('dt', {}, label), h('dd', {}, euro(v)))
		const part = (k, title, rows, columns, note) => k && rows.length > 0 && h('section', { class: 'ttc-card' }, h('h3', {}, title), table(k, rows, columns, (x) => editor(k, x, refresh), ''), h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, note))
		return [
			h('section', { class: 'ttc-card' }, h('dl', { class: 'ttc-facts' }, fact('Nu op de bank', balance('bank', 'opening_bank_cents')), fact('Nu in kas', balance('cash', 'opening_cash_cents')), fact(`Resultaat ${name(year)}`, all('income') - all('expense')))),
			h('div', { class: 'ttc-row ttc-between', style: 'margin:18px 0;flex-wrap:nowrap' }, turn(year - 1), h('strong', {}, `Boekjaar ${name(year)}`), turn(year + 1)),
			h('div', { class: 'ttc-two' }, side('income', 'Inkomsten'), side('expense', 'Uitgaven')),
			h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Dagboek'), h('div', { class: 'ttc-row' },
				h('input', { type: 'search', class: 'ttc-search', placeholder: 'Zoeken', 'aria-label': 'Zoeken in het dagboek', value: search, oninput: (e) => { search = e.target.value; fill() } }),
				p.write && btn('Boeking toevoegen', async () => editor(entry, null, refresh, { title: 'Nieuwe boeking', refs, start: { entry_date: today() } }), 'primary'))), list),
			part(claim, 'Onkostennota’s', [...kid('expense_claim')].sort((a, b) => b.data.claim_date.localeCompare(a.data.claim_date)), ['description', 'name', 'claim_date', 'amount_cents', 'status'], 'Een nota indienen, goedkeuren of betalen doe je in de app.'),
			part(till, 'Kassatellingen', kid('till_count').filter((t) => t.data.count_date >= from && t.data.count_date < until).sort((a, b) => b.data.count_date.localeCompare(a.data.count_date)), ['count_date', 'opening_cents', 'counted_cents', 'left_cents', 'note'], 'De kassa tellen doe je in de app.'),
			h('p', { class: 'ttc-muted ttc-small' }, 'Lidgelden, bankafschriften, het beginsaldo en de start van het boekjaar beheer je in de app. Een betaald lidgeld staat hier als “Lidgeld”, zonder naam.')]
	}
	const viewOf = (p) => VIEWS[p.part] || { columns: p.fields.filter((f) => f.type !== 'ref' && !f.long).slice(0, 7).map((f) => f.name), sort: by((r) => r.data[p.fields[0].name]) }
	const facts = (p, r, names) => h('section', { class: 'ttc-card' }, h('dl', { class: 'ttc-facts' }, names.map((n) => fieldOf(p, n)).filter(Boolean).map((f) => h('div', {}, h('dt', {}, f.label), h('dd', { class: 'ttc-text' }, link(f, r.data[f.name]))))))
	const table = (p, list, columns, open, empty) => {
		const cols = columns.filter((c) => typeof c !== 'string' || fieldOf(p, c)).map((c) => {
			if (typeof c !== 'string') return { label: c[0], cell: c[1], cls: c[2] }
			const f = fieldOf(p, c)
			return { label: f.label, cell: (r) => show(f, r.data[c]), cls: f.type === 'int' || f.type === 'money' ? 'num' : c === 'bought_on' ? 'opt' : null }
		})
		return h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.cls }, c.label)))),
			h('tbody', {}, list.length ? list.map((r) => h('tr', { class: 'click', onclick: () => open(r) }, cols.map((c, n) => h('td', { class: c.cls }, n === 0 ? [h('button', { type: 'button' }, c.cell(r)), ' ', onTheWay(r)] : c.cell(r)))))
				: h('tr', {}, h('td', { colspan: cols.length, class: 'ttc-muted' }, empty)))))
	}

	let search = ''
	let all = false
	const notes = (p) => [
		...(p.status !== 'ok' ? [h('p', { class: 'ttc-note' }, (p.message || 'Dit onderdeel is nog niet gesynchroniseerd.') + ' Je kunt hier voortwerken: je wijzigingen gaan later naar de app.')] : []),
		...(p.direction === 'in' ? [h('p', { class: 'ttc-note' }, 'Dit onderdeel wijzig je in de app. Hier kun je alleen kijken.')] : [])]
	const drawPart = (p) => {
		if (page() !== p.part) return
		const v = viewOf(p)
		const refresh = async () => { drawPart(await api('GET', 'part/' + p.part)); sync(p.part) }
		if (sub() && v.page) {
			const r = p.records.find((x) => x.id === sub())
			if (!r) return go(p.part)
			const first = p.fields.find((f) => f.type !== 'ref')
			return main.replaceChildren(
				h('p', { class: 'ttc-back' }, h('a', { href: '#' + p.part }, '← ' + p.label)),
				h('div', { class: 'ttc-row ttc-between ttc-head' }, h('h2', {}, show(first, r.data[first.name]), ' ', onTheWay(r)),
					btn(p.write ? 'Wijzigen' : 'Alles bekijken', async () => editor(p, r, refresh, { deleted: async () => { go(p.part) } }))),
				...notes(p), ...v.page(p, r, refresh).filter(Boolean))
		}
		const partFor = (name) => name === p.part ? p : p.children[name]
		const attention = p.issues.length ? [h('section', { class: 'ttc-card' }, h('h3', {}, `Aandacht nodig (${p.issues.length})`), p.issues.map((i) => issueCard(i, partFor(i.part)?.fields.find((f) => f.name === i.field), refresh)))] : []
		const bin = p.bin.length ? [h('details', { style: 'margin-top:24px' }, h('summary', {}, `Prullenbak (${p.bin.length})`), h('p', { class: 'ttc-muted ttc-small' }, 'Blijft 30 dagen bewaard.'),
			p.bin.map((r) => h('div', { class: 'ttc-row ttc-between ttc-issue' }, h('span', {}, h('strong', {}, r.title), h('span', { class: 'ttc-muted ttc-small' }, ` gewist door ${r.changed_by || 'onbekend'}, ${when(r.deleted_at)}`)),
				p.write && btn('Terugzetten', async () => { await api('POST', `part/${r.part}/record/${r.id}/restore`); await refresh() }))))] : []
		if (v.list) return main.replaceChildren(
			h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, p.label), h('p', { class: 'ttc-muted ttc-small' }, `Gelijk met de app: ${when(p.last_sync)}`)),
				p.write && btn('Categorie toevoegen', async () => editor(p, null, refresh, { title: 'Nieuwe categorie' }))),
			...notes(p), ...attention, ...v.list(p, refresh, () => drawPart(p)).filter(Boolean), ...bin)
		const open = (r) => v.open === 'page' ? go(p.part + '/' + r.id) : editor(p, r, refresh)
		const columns = typeof v.columns === 'function' ? v.columns(p) : v.columns
		const list = h('div')
		const fill = () => {
			const q = search.toLowerCase()
			const found = p.records.filter((r) => (!q || p.fields.some((f) => f.type !== 'ref' && show(f, r.data[f.name]).toLowerCase().includes(q))) && (all || q || !v.filter || !v.filter[1](r))).sort(v.sort)
			list.replaceChildren(table(p, found, columns, open, q ? 'Niets gevonden.' : 'Nog niets.'))
		}
		const find = h('input', { type: 'search', class: 'ttc-search', placeholder: 'Zoeken', 'aria-label': 'Zoeken', value: search, oninput: (e) => { search = e.target.value; fill() } })
		const more = v.filter && p.records.some(v.filter[1]) && h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: all, onchange: (e) => { all = e.target.checked; drawPart(p) } }), v.filter[0])
		fill()
		main.replaceChildren(
			h('div', { class: 'ttc-row ttc-between ttc-head' },
				h('div', {}, h('h2', {}, p.label), v.sum && h('p', {}, v.sum(p)), h('p', { class: 'ttc-muted ttc-small' }, `${v.filter && !all ? p.records.filter((r) => !v.filter[1](r)).length : p.records.length} in de lijst · gelijk met de app: ${when(p.last_sync)}`)),
				h('div', { class: 'ttc-row' }, more, find, p.write && btn(v.add || 'Toevoegen', async () => editor(p, null, refresh, { hide: v.hideNew }), 'primary'))),
			...notes(p),
			...attention,
			list,
			...bin)
	}
	const sync = async (part) => {
		try {
			const p = await api('POST', `part/${part}/sync`)
			if (!main.querySelector('dialog') && !['SELECT', 'INPUT'].includes(main.contains(document.activeElement) ? document.activeElement.tagName : '')) drawPart(p) // never under someone's hands
		} catch { /* the page keeps what it shows */ }
	}

	// --- managing the link ---
	const ACTIONS = { created: 'toegevoegd', changed: 'gewijzigd', deleted: 'gewist', restored: 'teruggezet', decided: 'gekozen', connected: 'Verbinding gemaakt', disconnected: 'Verbinding verbroken', settings: 'instellingen gewijzigd', field: 'nieuw veld in gebruik', compare: 'alles opnieuw vergeleken', adapt: 'velden aangepast aan de app' }
	const drawAdmin = (a) => {
		if (page() !== 'koppeling') return
		const partOf = (name) => a.parts.find((p) => p.part === name)
		const refresh = async () => { drawAdmin(await api('GET', 'admin')); start = await api('GET', 'start'); drawNav() }
		const redraw = async (promise) => { drawAdmin(await promise); start = await api('GET', 'start'); drawNav() }

		const url = h('input', { type: 'url', required: true, value: a.url || 'https://trainersapp-eight.vercel.app' })
		const key = h('input', { type: 'password', required: true, autocomplete: 'off', placeholder: 'ttk_…' })
		const connect = h('button', { type: 'submit', class: 'primary' }, a.connected ? 'Nieuwe sleutel gebruiken' : 'Verbinden')
		const form = h('form', { onsubmit: (e) => run(connect, () => redraw(api('POST', 'admin/connect', { url: url.value, key: key.value })))(e) },
			h('div', { class: 'ttc-grid' }, h('label', {}, 'Adres van de app', url), h('label', {}, 'Sleutel', key)),
			h('p', { class: 'ttc-muted ttc-small', style: 'margin:10px 0' }, 'Maak de sleutel in de Tafeltennis App: Club, Koppeling met Nextcloud. Ze wordt hier versleuteld bewaard.'), connect)

		const state = (p) => [
			p.enabled && p.message && h('p', { class: 'ttc-note bad', style: 'margin:12px 0 0' }, p.message),
			h('p', { class: 'ttc-muted', style: 'margin:8px 0 14px' }, p.parent && h('strong', {}, p.label + ': '), `App: ${p.count_app ?? '–'} · Nextcloud: ${p.count_cloud} · onderweg naar de app: ${p.waiting} · prullenbak: ${p.bin}`, !p.parent && ` · laatst gelijk: ${when(p.last_sync)}`),
			p.enabled && p.status === 'changed' && h('p', { style: 'margin-top:10px' }, btn('Verdergaan met de velden van de app', () => redraw(api('POST', `admin/part/${p.part}/adapt`)))),
			p.new_fields.map((f) => h('div', { class: 'ttc-note ttc-row ttc-between' }, h('span', {}, 'De app heeft een nieuw veld: ', h('strong', {}, f.label)), btn('In gebruik nemen', () => redraw(api('POST', `admin/part/${p.part}/field`, { name: f.name })))))]
		const part = (p) => {
			const kids = a.parts.filter((x) => x.parent === p.part)
			const worst = [p, ...kids].find((x) => x.status !== 'ok') || p
			const on = h('input', { type: 'checkbox', checked: p.enabled })
			const dir = h('select', { 'aria-label': 'Richting' }, h('option', { value: 'both' }, 'In twee richtingen'), h('option', { value: 'in' }, 'Alleen van de app naar Nextcloud'))
			dir.value = p.direction
			const levels = a.groups.map((g) => {
				const s = h('select', { 'aria-label': 'Toegang voor ' + g.name }, h('option', { value: '' }, 'Geen toegang'), h('option', { value: 'read' }, 'Bekijken'), h('option', { value: 'write' }, 'Bekijken en wijzigen'))
				s.value = p.access[g.id] || ''
				return [g, s]
			})
			return h('section', { class: 'ttc-card' },
				h('div', { class: 'ttc-row ttc-between' }, h('h3', { style: 'margin:0' }, p.label), p.enabled ? tag(worst.status) : h('span', { class: 'ttc-tag' }, 'Uit')),
				[p, ...kids].map(state),
				h('div', { class: 'ttc-row', style: 'margin-bottom:14px' }, h('label', { class: 'inline' }, on, 'Koppelen'), p.readonly ? h('span', { class: 'ttc-muted' }, 'Alleen van de app naar Nextcloud') : h('div', { style: 'width:280px' }, dir)),
				h('details', { open: !p.enabled }, h('summary', {}, 'Wie mag dit zien of wijzigen?'),
					h('p', { class: 'ttc-muted ttc-small', style: 'margin:6px 0 10px' }, 'Beheerders van Nextcloud mogen altijd alles.'),
					h('div', { class: 'ttc-access' }, levels.map(([g, s]) => [h('span', {}, g.name), s]))),
				h('div', { class: 'ttc-row', style: 'margin-top:16px' },
					btn('Bewaren', () => redraw(api('POST', `admin/part/${p.part}`, { enabled: on.checked, direction: dir.value, access: Object.fromEntries(levels.filter(([, s]) => s.value).map(([g, s]) => [g.id, s.value])) })), 'primary'),
					p.enabled && btn('Alles opnieuw vergelijken', () => redraw(api('POST', `admin/part/${p.part}/compare`)))))
		}

		const logRow = (l) => {
			const p = partOf(l.part)
			const changes = l.detail && l.action !== 'settings' && p ? Object.entries(l.detail).map(([k, [o, n]]) => {
				const f = p.fields.find((x) => x.name === k)
				return h('div', { class: 'ttc-small' }, `${f?.label || k}: `, h('span', { class: 'ttc-old' }, short(f, o)), ' ', short(f, n))
			}) : null
			return h('tr', {}, h('td', { style: 'white-space:nowrap' }, when(l.at)), h('td', {}, l.actor || '–'), h('td', { class: 'opt' }, l.side === 'app' ? 'App' : 'Nextcloud'), h('td', {}, l.title ? [h('strong', {}, l.title), ' '] : null, ACTIONS[l.action] || l.action, changes))
		}

		main.replaceChildren(
			h('div', { class: 'ttc-row ttc-between ttc-head' },
				h('div', {}, h('h2', {}, 'Koppeling met de Tafeltennis App'), h('p', { class: 'ttc-muted' }, 'De app en Nextcloud bewaren allebei de clubgegevens en worden elke 5 minuten gelijkgezet.')),
				a.connected && btn('Nu synchroniseren', () => redraw(api('POST', 'admin/sync')), 'primary')),
			h('section', { class: 'ttc-card' }, h('h3', {}, 'Verbinding'),
				a.connected
					? [h('div', { class: 'ttc-row ttc-between' }, h('p', {}, h('span', { class: 'ttc-tag ok' }, 'Verbonden'), ' ', h('strong', {}, a.club), h('span', { class: 'ttc-muted' }, ' via ' + a.url)), btn('Verbreken', () => redraw(api('POST', 'admin/disconnect')))),
						h('details', { style: 'margin-top:12px' }, h('summary', {}, 'Sleutel vervangen'), h('div', { style: 'margin-top:10px' }, form))]
					: form),
			...(a.issues.length ? [h('section', { class: 'ttc-card' }, h('h3', {}, `Aandacht nodig (${a.issues.length})`), a.issues.map((i) => issueCard(i, partOf(i.part)?.fields.find((f) => f.name === i.field), refresh)))] : []),
			...a.parts.filter((p) => !p.parent).map(part),
			h('section', { class: 'ttc-card' }, h('h3', {}, 'Logboek'), a.log.length
				? h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Wanneer'), h('th', {}, 'Wie'), h('th', { class: 'opt' }, 'Waar'), h('th', {}, 'Wat'))), h('tbody', {}, a.log.map(logRow))))
				: h('p', { class: 'ttc-muted' }, 'Nog niets.')))
	}

	let shown = ''
	const route = async () => {
		drawNav()
		const here = page()
		if (here !== shown) { search = ''; all = false; events = null; shown = here }
		try {
			if (here === 'koppeling' && start.admin) return drawAdmin(await api('GET', 'admin'))
			if (start.parts.some((p) => p.part === here)) { drawPart(await api('GET', 'part/' + here)); return sync(here) }
			if (start.parts.length) return go(start.parts[0].part)
			if (start.admin) return go('koppeling')
			main.replaceChildren(h('h2', {}, 'Club'), h('p', {}, 'Je hebt nog geen toegang tot een onderdeel. Vraag het aan een beheerder van Nextcloud.'))
		} catch (e) { main.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)) }
	}
	window.addEventListener('hashchange', route)
	api('GET', 'start').then((s) => { start = s; return route() }).catch((e) => main.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
})()
