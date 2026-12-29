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
	const show = (f, v) => {
		if (v === null || v === undefined || v === '') return '–'
		if (!f) return String(v)
		if (f.type === 'money') return euro(v)
		if (f.type === 'date') return new Intl.DateTimeFormat('nl-BE', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(v + 'T00:00:00Z'))
		if (f.type === 'choice') return (f.options.find((o) => o[0] === v) || [v, v])[1]
		return String(v)
	}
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
	const drawNav = () => {
		const here = location.hash.slice(1)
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
			buttons = [btn(`Nextcloud: ${show(field, i.cloud)}`, settle('cloud')), btn(`App: ${show(field, i.app)}`, settle('app'))]
		} else if (i.kind === 'double') {
			const other = i.winner === 'cloud' ? 'app' : 'cloud'
			text = `${label} is aan beide kanten gewijzigd. De laatste wijziging telt: ${show(field, i[i.winner])} (uit ${i.winner === 'cloud' ? 'Nextcloud' : 'de app'}).`
			buttons = [btn('In orde', settle('keep')), btn(`Toch ${show(field, i[other])} nemen`, settle(other))]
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
	const editor = (p, r, done) => {
		const inputs = {}
		const field = (f) => {
			const v = r ? r.data[f.name] : f.type === 'choice' && f.required ? f.options.find((o) => o[0] === 'good')?.[0] ?? f.options[0][0] : f.type === 'int' && f.required ? 1 : null
			let el
			if (f.type === 'choice') {
				el = h('select', {}, !f.required && h('option', { value: '' }, '–'), f.options.map((o) => h('option', { value: o[0] }, o[1])))
				el.value = v ?? ''
			} else if (f.type === 'money') {
				el = h('input', { inputmode: 'decimal', placeholder: '0,00', value: v === null || v === undefined ? '' : (v / 100).toFixed(2).replace('.', ',') })
			} else {
				el = h('input', { type: { int: 'number', date: 'date' }[f.type] || 'text', min: f.min, max: f.type === 'int' ? f.max : null, maxlength: f.type === 'text' ? f.max : null, required: f.required, value: v ?? '' })
			}
			el.disabled = !p.write
			inputs[f.name] = el
			return h('label', { class: f.name === 'note' || f === p.fields[0] ? 'wide' : null }, f.label + (f.required ? ' *' : ''), el)
		}
		const error = h('p', { class: 'ttc-error', role: 'alert' })
		const save = h('button', { type: 'submit', class: 'primary' }, 'Bewaren')
		const form = h('form', {},
			h('h3', {}, r ? r.data[p.fields[0].name] : 'Nieuw'),
			h('div', { class: 'ttc-grid' }, p.fields.map(field)),
			r && h('p', { class: 'ttc-muted ttc-small' }, `Laatst gewijzigd door ${r.changed_by || 'onbekend'}, ${when(r.changed_at)}`),
			error,
			h('div', { class: 'ttc-row ttc-between' },
				h('div', { class: 'ttc-row' }, p.write && save, h('button', { type: 'button', onclick: () => dialog.close() }, p.write ? 'Annuleren' : 'Sluiten')),
				r && p.write && btn('Wissen', async () => { await api('POST', `part/${p.part}/record/${r.id}/delete`); dialog.close(); await done() }, 'error')))
		form.addEventListener('submit', async (e) => {
			e.preventDefault()
			error.textContent = ''
			save.disabled = true
			try {
				const values = {}
				for (const f of p.fields) {
					let v = inputs[f.name].value.trim()
					if (f.type === 'money' && v !== '') {
						const m = v.replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
						if (!/^\d+(\.\d{1,2})?$/.test(m)) throw new Error(`${f.label} is geen geldig bedrag.`)
						v = String(Math.round(Number(m) * 100))
					}
					const was = r ? r.data[f.name] : null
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

	let search = ''
	const drawPart = (p) => {
		if (location.hash.slice(1) !== p.part) return
		const refresh = async () => { drawPart(await api('GET', 'part/' + p.part)); sync(p.part) }
		const columns = p.fields.filter((f) => f.name !== 'note')
		const num = (f) => f.type === 'int' || f.type === 'money' ? 'num' : f.type === 'date' ? 'opt' : null
		const rows = h('tbody')
		const fill = () => {
			const q = search.toLowerCase()
			const list = p.records.filter((r) => !q || p.fields.some((f) => show(f, r.data[f.name]).toLowerCase().includes(q)))
				.sort((a, b) => String(a.data.category ?? '~').localeCompare(String(b.data.category ?? '~'), 'nl') || String(a.data[p.fields[0].name]).localeCompare(String(b.data[p.fields[0].name]), 'nl'))
			rows.replaceChildren(...list.map((r) => h('tr', { class: 'click', onclick: () => editor(p, r, refresh) },
				columns.map((f, n) => h('td', { class: num(f) }, n === 0 ? [h('button', { type: 'button' }, show(f, r.data[f.name])), r.waiting && h('span', { class: 'ttc-tag wait', style: 'margin-inline-start:8px', title: 'Nog niet in de app' }, 'onderweg')] : show(f, r.data[f.name]))))))
			if (!list.length) rows.append(h('tr', {}, h('td', { colspan: columns.length, class: 'ttc-muted' }, q ? 'Niets gevonden.' : 'Nog niets.')))
		}
		const find = h('input', { type: 'search', class: 'ttc-search', placeholder: 'Zoeken', 'aria-label': 'Zoeken', value: search, oninput: (e) => { search = e.target.value; fill() } })
		fill()
		main.replaceChildren(
			h('div', { class: 'ttc-row ttc-between ttc-head' },
				h('div', {}, h('h2', {}, p.label), h('p', { class: 'ttc-muted ttc-small' }, `${p.records.length} in de lijst · gelijk met de app: ${when(p.last_sync)}`)),
				h('div', { class: 'ttc-row' }, find, p.write && btn('Toevoegen', async () => editor(p, null, refresh), 'primary'))),
			...(p.status !== 'ok' ? [h('p', { class: 'ttc-note' }, (p.message || 'Dit onderdeel is nog niet gesynchroniseerd.') + ' Je kunt hier voortwerken: je wijzigingen gaan later naar de app.')] : []),
			...(p.direction === 'in' ? [h('p', { class: 'ttc-note' }, 'Dit onderdeel wijzig je in de app. Hier kun je alleen kijken.')] : []),
			...(p.issues.length ? [h('section', { class: 'ttc-card' }, h('h3', {}, `Aandacht nodig (${p.issues.length})`), p.issues.map((i) => issueCard(i, p.fields.find((f) => f.name === i.field), refresh)))] : []),
			h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, columns.map((f) => h('th', { class: num(f) }, f.label)))), rows)),
			...(p.bin.length ? [h('details', { style: 'margin-top:24px' }, h('summary', {}, `Prullenbak (${p.bin.length})`), h('p', { class: 'ttc-muted ttc-small' }, 'Blijft 30 dagen bewaard.'),
				p.bin.map((r) => h('div', { class: 'ttc-row ttc-between ttc-issue' }, h('span', {}, h('strong', {}, r.data[p.fields[0].name]), h('span', { class: 'ttc-muted ttc-small' }, ` gewist door ${r.changed_by || 'onbekend'}, ${when(r.deleted_at)}`)),
					p.write && btn('Terugzetten', async () => { await api('POST', `part/${p.part}/record/${r.id}/restore`); await refresh() }))))] : []))
	}
	const sync = async (part) => {
		try {
			const p = await api('POST', `part/${part}/sync`)
			if (!main.querySelector('dialog')) drawPart(p) // never under someone's hands
		} catch { /* the page keeps what it shows */ }
	}

	// --- managing the link ---
	const ACTIONS = { created: 'toegevoegd', changed: 'gewijzigd', deleted: 'gewist', restored: 'teruggezet', decided: 'gekozen', connected: 'Verbinding gemaakt', disconnected: 'Verbinding verbroken', settings: 'instellingen gewijzigd', field: 'nieuw veld in gebruik', compare: 'alles opnieuw vergeleken', adapt: 'velden aangepast aan de app' }
	const drawAdmin = (a) => {
		if (location.hash.slice(1) !== 'koppeling') return
		const partOf = (name) => a.parts.find((p) => p.part === name)
		const refresh = async () => { drawAdmin(await api('GET', 'admin')); start = await api('GET', 'start'); drawNav() }
		const redraw = async (promise) => { drawAdmin(await promise); start = await api('GET', 'start'); drawNav() }

		const url = h('input', { type: 'url', required: true, value: a.url || 'https://trainersapp-eight.vercel.app' })
		const key = h('input', { type: 'password', required: true, autocomplete: 'off', placeholder: 'ttk_…' })
		const connect = h('button', { type: 'submit', class: 'primary' }, a.connected ? 'Nieuwe sleutel gebruiken' : 'Verbinden')
		const form = h('form', { onsubmit: (e) => run(connect, () => redraw(api('POST', 'admin/connect', { url: url.value, key: key.value })))(e) },
			h('div', { class: 'ttc-grid' }, h('label', {}, 'Adres van de app', url), h('label', {}, 'Sleutel', key)),
			h('p', { class: 'ttc-muted ttc-small', style: 'margin:10px 0' }, 'Maak de sleutel in de Tafeltennis App: Club, Koppeling met Nextcloud. Ze wordt hier versleuteld bewaard.'), connect)

		const part = (p) => {
			const on = h('input', { type: 'checkbox', checked: p.enabled })
			const dir = h('select', { 'aria-label': 'Richting' }, h('option', { value: 'both' }, 'In twee richtingen'), h('option', { value: 'in' }, 'Alleen van de app naar Nextcloud'))
			dir.value = p.direction
			const levels = a.groups.map((g) => {
				const s = h('select', { 'aria-label': 'Toegang voor ' + g.name }, h('option', { value: '' }, 'Geen toegang'), h('option', { value: 'read' }, 'Bekijken'), h('option', { value: 'write' }, 'Bekijken en wijzigen'))
				s.value = p.access[g.id] || ''
				return [g, s]
			})
			return h('section', { class: 'ttc-card' },
				h('div', { class: 'ttc-row ttc-between' }, h('h3', { style: 'margin:0' }, p.label), p.enabled ? tag(p.status) : h('span', { class: 'ttc-tag' }, 'Uit')),
				p.enabled && p.message && h('p', { class: 'ttc-note bad', style: 'margin:12px 0 0' }, p.message),
				h('p', { class: 'ttc-muted', style: 'margin:8px 0 14px' }, `App: ${p.count_app ?? '–'} · Nextcloud: ${p.count_cloud} · onderweg naar de app: ${p.waiting} · prullenbak: ${p.bin} · laatst gelijk: ${when(p.last_sync)}`),
				p.enabled && p.status === 'changed' && h('p', { style: 'margin-top:10px' }, btn('Verdergaan met de velden van de app', () => redraw(api('POST', `admin/part/${p.part}/adapt`)))),
				p.new_fields.map((f) => h('div', { class: 'ttc-note ttc-row ttc-between' }, h('span', {}, 'De app heeft een nieuw veld: ', h('strong', {}, f.label)), btn('In gebruik nemen', () => redraw(api('POST', `admin/part/${p.part}/field`, { name: f.name }))))),
				h('div', { class: 'ttc-row', style: 'margin-bottom:14px' }, h('label', { class: 'inline' }, on, 'Koppelen'), h('div', { style: 'width:280px' }, dir)),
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
				return h('div', { class: 'ttc-small' }, `${f?.label || k}: `, h('span', { class: 'ttc-old' }, show(f, o)), ' ', show(f, n))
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
			...a.parts.map(part),
			h('section', { class: 'ttc-card' }, h('h3', {}, 'Logboek'), a.log.length
				? h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Wanneer'), h('th', {}, 'Wie'), h('th', { class: 'opt' }, 'Waar'), h('th', {}, 'Wat'))), h('tbody', {}, a.log.map(logRow))))
				: h('p', { class: 'ttc-muted' }, 'Nog niets.')))
	}

	const route = async () => {
		drawNav()
		const here = location.hash.slice(1)
		search = ''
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
