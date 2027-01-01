/* The Club app: plain JavaScript, no build step. Text always goes in as text, never as HTML. */
(() => {
	'use strict'
	const base = OC.generateUrl('/apps/ttcclub')
	const main = document.getElementById('ttc-main')
	const nav = document.getElementById('ttc-nav')
	main.closest('#app-content').lang = $lang
	let start = { parts: [], admin: false, alone: false } // alone: the club works without the Tafeltennis App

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
	/** The names of parts, fields and choices come from the server in Dutch. The records themselves stay as they were typed. */
	const named = (x) => {
		if ($lang === 'nl' || x === null || typeof x !== 'object') return x
		if (Array.isArray(x)) { x.forEach(named); return x }
		if (typeof x.label === 'string' && (x.part || x.type)) x.label = $tx(x.label)
		if (x.type === 'choice' && Array.isArray(x.options)) x.options = x.options.map((o) => Array.isArray(o) ? [o[0], $t(o[1]), ...o.slice(2)] : o)
		for (const [k, v] of Object.entries(x)) if (!['records', 'data', 'options'].includes(k)) named(v)
		return x
	}
	/**
	 * What was read of a part since this page was opened, with the mark the server gave it (see Told.php): opening it again shows it at once,
	 * and the server only says when it is still the same. It stays in this page and is gone when the page closes.
	 */
	const known = new Map(), keyOf = (path) => path.startsWith('part/') || path === 'home' ? path.replace(/\/sync$/, '') : null
	const seen = (path) => { const k = known.get(path); return k && !k.old ? k.json : undefined }
	const api = async (method, path, body) => {
		let res
		const key = body === undefined && keyOf(path), had = key && known.get(key)
		try {
			res = await fetch(base + '/api/' + path, {
				method,
				headers: { requesttoken: OC.requestToken, 'Content-Type': 'application/json', Accept: 'application/json', ...(had ? { 'X-Club-Tag': had.tag } : {}) },
				body: body === undefined ? undefined : JSON.stringify(body),
			})
		} catch {
			throw new Error($t('Geen verbinding. Probeer opnieuw.'))
		}
		const json = await res.json().catch(() => null)
		if (!res.ok || !json) throw Object.assign(new Error($tx(json?.error) || $t('Dat lukte niet. Probeer opnieuw.')), { status: res.status })
		if (json.same === true && had) { had.old = false; return Object.assign(had.json, { last_sync: json.last_sync }) }
		const tag = key && res.headers.get('X-Club-Tag')
		if (tag) known.set(key, { tag, json })
		else if (!key && method !== 'GET') for (const k of known.values()) k.old = true // after a change nothing is shown before the server has been asked
		return named(json)
	}
	const when = (ms) => ms ? new Intl.DateTimeFormat($loc, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : $t('nog niet')
	const euro = (c) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(c / 100)
	const cents = (text, label, negative = false) => {
		const m = text.trim().replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
		if (m === '') return ''
		if (!(negative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/).test(m)) throw new Error($t`${label} is geen geldig bedrag.`)
		return String(Math.round(Number(m) * 100))
	}
	const MONTHS = Array.from({ length: 12 }, (_, n) => new Intl.DateTimeFormat($loc, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, n, 15))))
	const show = (f, v) => {
		if (v === null || v === undefined || v === '') return '–'
		if (!f) return String(v)
		if (f.type === 'money') return euro(v)
		if (f.format === 'month') return MONTHS[v - 1] || String(v)
		if (f.type === 'bool') return v ? $t('Ja') : $t('Nee')
		if (f.type === 'ref') return $t('gekoppeld')
		if (f.type === 'date') return new Intl.DateTimeFormat($loc, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(v + 'T00:00:00Z'))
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
		: f?.format === 'email' && v ? h('a', { href: 'mailto:' + v }, v) : f?.format === 'tel' && v ? h('a', { href: 'tel:' + v.replace(/[^\d+]/g, '') }, v) : show(f, v)
	const STATUS = {
		ok: ['ok', $t('In orde')], new: ['wait', $t('Nog niet gestart')], waiting: ['wait', $t('Wacht op synchronisatie')], offline: ['wait', $t('App niet bereikbaar')],
		broken: ['bad', $t('Gepauzeerd')], changed: ['bad', $t('Gepauzeerd')], reset: ['bad', $t('Gepauzeerd')], key: ['bad', $t('Sleutel geweigerd')], request: ['bad', $t('Fout')],
	}
	const tag = (s) => { const [c, t] = STATUS[s] || ['', s]; return h('span', { class: 'ttc-tag ' + c }, t) }
	// A short message; Nextcloud itself has none for apps without a build step.
	const say = (text, wrong = false) => {
		document.querySelector('.ttc-say')?.remove()
		const el = h('div', { class: 'ttc-say' + (wrong ? ' bad' : ''), role: wrong ? 'alert' : 'status', popover: 'manual', onclick: () => el.remove() }, text)
		document.body.append(el)
		el.showPopover?.() // above an open window
		setTimeout(() => el.remove(), wrong ? 10000 : 6000)
	}
	const run = (button, f) => async (e) => {
		e?.preventDefault()
		button.disabled = true
		try { await f() } catch (err) { say(err.message, true) } finally { button.disabled = false }
	}
	const btn = (text, f, cls = '') => { const b = h('button', { type: 'button', class: cls }, text); b.addEventListener('click', run(b, f)); return b }

	// A button that opens a short list of buttons.
	const menu = (text, ...items) => {
		const list = items.flat(9).filter(Boolean)
		return list.length > 0 && h('details', { class: 'ttc-more', onclick: (e) => { if (e.target.closest('button')) e.currentTarget.open = false }, onkeydown: (e) => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.firstChild.focus() } } },
			h('summary', {}, text), h('div', { class: 'ttc-more-list' }, list))
	}
	document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('.ttc-more[open]')) if (!d.contains(e.target)) d.open = false })
	const ICONS = {
		start: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', player: 'M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.4c2.3.8 3.5 2.8 3.5 5.6',
		member_past: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2', fin_category: 'M3 6h18v13H3zM3 10.5h18M7 15h4', event_order: 'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6M9 12h6',
		sponsor: 'M12 20s-8-4.8-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.2 12 20 12 20z', board_meeting: 'M4 5h16v11H10l-5 4v-4H4z', board_action: 'M4 12.5l5 5L20 6.5',
		board_calendar_item: 'M4 6h16v14H4zM4 10.5h16M8 3v5M16 3v5', volunteer_event: 'M6 21V4h12l-3 4 3 4H6', club_activity: 'M4 11a8 8 0 0 1 14-4l2 2M20 4v5h-5M20 13a8 8 0 0 1-14 4l-2-2M4 20v-5h5',
		material: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', toegang: 'M8 14.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM11.5 11.5H21M18 11.5v3.5M14.5 11.5v2.5', koppeling: 'M9 12h6M10 7H8a5 5 0 0 0 0 10h2M14 7h2a5 5 0 0 1 0 10h-2', menu: 'M4 7h16M4 12h16M4 17h16',
		personen: 'M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2.5 19.5c.5-3.4 3-5.3 6.5-5.3s6 1.900 6.5 5.300M16 5a3.300 3.300 0 0 1 0 6.400M18 14.600c2 .7 3.200 2.300 3.500 4.900', account: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 20c.6-3.6 3.4-5.6 7-5.6M15 17.5l2 2 4-4.5', training_group: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2', ic_team: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1.2 4.5 3.4 4.8M17 6h3c0 3-1.2 4.5-3.4 4.8M12 14v3.5M8.5 20h7', assessment: 'M4 19h16M6 15l4-4 3 3 5-7M14.5 7H18v3.5', injury: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z',
		chat: 'M4 5h16v11H10l-5 4v-4H4z', phone: 'M6 3h4l2 5-2.5 1.5a12 12 0 0 0 5 5L16 12l5 2v4a2.5 2.5 0 0 1-2.5 2.5C10.5 20.5 3.5 13.5 3.5 5.5A2.5 2.5 0 0 1 6 3z', mail: 'M3 6h18v13H3zM3 7l9 7 9-7',
	}
	Object.assign(ICONS, { overzicht: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z', handtekening: 'M4 20h16M4 15c3-8 6-11 7.5-10S9 15 11 15s2.5-4 4-4 .5 4 2.5 4H20', applicant: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM3 20c0-4 3-6 7-6 1.6 0 3 .3 4.2 1M18 14v7M14.5 17.5h7', clearance: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5', cijfers: 'M4 20h16M6.5 20v-7M12 20V5M17.5 20v-11', drill: 'M4 5a3 3 0 0 1 3-2h13v15H7a3 3 0 0 0-3 3zM4 5v16h16M9 8h7M9 12h5', shop_item: 'M5 8h14l1 12H4zM8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5', survey: 'M5 3h14v18H5zM8.5 8h7M8.5 12h7M8.5 16h4', ladder: 'M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8', club_tour: 'M4 5h5v5h6M4 19h5v-5h6M15 8v8h5', camp: 'M12 4L3 20h18zM12 12l-4 8M12 12l4 8' })
	const icon = (name) => {
		const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
		el.setAttribute('viewBox', '0 0 24 24'); el.setAttribute('aria-hidden', 'true'); el.setAttribute('class', 'ttc-icon')
		line.setAttribute('d', ICONS[name] || ICONS.material)
		el.append(line)
		return el
	}

	// --- navigation ---
	const GROUPS = [[$t('Leden'), ['player', 'applicant', 'member_past', 'chat']], [$t('Sport'), ['training_group', 'account', 'ic_team', 'drill', 'assessment', 'injury']], [$t('Activiteiten'), ['volunteer_event', 'event_order', 'club_activity', 'club_tour', 'ladder', 'camp']], [$t('Geld'), ['fin_category', 'shop_item', 'sponsor']], [$t('Bestuur'), ['board_meeting', 'board_action', 'board_calendar_item', 'survey', 'material', 'clearance']]]
	/** Each group has one page with all its widgets; the name in the address, in the order of GROUPS. */
	const SIGHT = ['leden', 'sport', 'activiteiten', 'geld', 'bestuur'], sights = () => SIGHT.filter((g) => start.tiles.filter((t) => t.group === g).length > 1)
	// With many parts only the group in use is open, plus what someone opened.
	const MANY = 12, opened = new Set((() => { try { return JSON.parse(localStorage.getItem('ttcclub-menu') || '[]') } catch { return [] } })())
	const go = (hash) => { location.hash = hash }
	const page = () => location.hash.slice(1).split('/')[0]
	const sub = () => location.hash.slice(1).split('/')[1] || null
	const hasStart = () => start.parts.length > 1
	const hasDoor = () => start.parts.some((p) => p.part === 'player' && p.level === 'write')
	const adminName = () => start.alone ? $t('Instellingen') : $t('Koppeling')
	/** On a phone there is one app for everyone, see mine.js: who is also a member or a trainer there changes at the top. */
	const roles = (() => { try { return JSON.parse(localStorage.getItem('ttc-app') || '[]').filter((x) => x !== 'staff') } catch { return [] } })()
	const ways = () => roles.length > 0 && h('div', { class: 'ttc-ways', role: 'group', 'aria-label': $t('Wat wil je zien?') }, roles.includes('me') && h('a', { href: `${base}/mijn#lid` }, $t('Mijn club')), roles.includes('trainer') && h('a', { href: `${base}/mijn#trainer` }, $t('Trainer')), h('span', { 'aria-current': 'page' }, $t('Beheer')))
	const oneApp = () => {
		const head = (tag, find, set) => { const el = document.head.querySelector(find) || document.head.appendChild(document.createElement(tag)); for (const [k, v] of Object.entries(set)) el.setAttribute(k, v) }
		head('link', 'link[rel=manifest]', { rel: 'manifest', href: `${base}/mijn/manifest.json` })
		head('link', 'link[rel=apple-touch-icon]', { rel: 'apple-touch-icon', href: OC.filePath('ttcclub', 'img', 'mijn-180.png') })
		head('meta', 'meta[name=apple-mobile-web-app-title]', { name: 'apple-mobile-web-app-title', content: $t('Mijn club') })
		if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) { document.body.classList.add('ttc-own'); head('meta', 'meta[name=viewport]', { content: 'width=device-width, initial-scale=1, viewport-fit=cover' }) }
		try { start.parts.length || start.admin ? localStorage.setItem('ttc-staff', '1') : localStorage.removeItem('ttc-staff') } catch { /* only this visit */ }
	}
	const drawNav = () => {
		const here = page(), placed = GROUPS.flatMap((g) => g[1])
		const item = (hash, text) => h('a', { href: '#' + hash, 'aria-current': here === hash ? 'page' : null }, icon(hash.startsWith('overzicht-') ? 'overzicht' : hash), text)
		const groups = [...GROUPS.map(([name, parts]) => [name, parts.map((x) => start.parts.find((p) => p.part === x)).filter(Boolean)]), [$t('Andere'), start.parts.filter((p) => !placed.includes(p.part))]].map(([name, parts]) => [name, parts.map((p) => [p.part, p.label])])
		for (const g of sights()) groups[SIGHT.indexOf(g)][1].unshift(['overzicht-' + g, $t('Overzicht')])
		if (start.parts.some((p) => p.part === 'player')) groups.find((g) => g[0] === $t('Bestuur'))[1].push(['cijfers', $t('Cijfers van de club')])
		groups.push([$t('Beheer'), [start.parts.length > 0 && ['handtekening', $t('Mijn handtekening')], hasDoor() && ['toegang', $t('Toegang leden')], start.admin && ['personen', $t('Personen en groepen')], start.admin && ['koppeling', adminName()]].filter(Boolean)])
		const fold = groups.reduce((n, g) => n + g[1].length, 0) > MANY
		const block = ([name, items]) => {
			const links = items.map(([hash, text]) => item(hash, text)), using = items.some(([hash]) => hash === here)
			if (!fold) return h('div', { class: 'ttc-group', role: 'group', 'aria-label': name }, h('span', { class: 'ttc-group-name' }, name), links)
			const box = h('details', { class: 'ttc-group', open: using || opened.has(name) }, h('summary', { class: 'ttc-group-name' }, name), links)
			box.querySelector('summary').addEventListener('click', () => { box.open ? opened.delete(name) : opened.add(name); try { localStorage.setItem('ttcclub-menu', JSON.stringify([...opened])) } catch { /* only this visit */ } })
			return box
		}
		const list = h('div', { class: 'ttc-nav-list', id: 'ttc-nav-list' }, hasStart() && item('start', $t('Start')), h('div', { class: 'ttc-groups' }, groups.filter((g) => g[1].length).map(block)))
		const toggle = h('button', { type: 'button', class: 'ttc-nav-toggle', 'aria-expanded': 'false', 'aria-controls': 'ttc-nav-list', onclick: () => { toggle.setAttribute('aria-expanded', String(nav.classList.toggle('open'))) } },
			icon('menu'), here === 'start' ? $t('Start') : here === 'koppeling' ? adminName() : here === 'toegang' ? $t('Toegang leden') : here === 'personen' ? $t('Personen en groepen') : here === 'cijfers' ? $t('Cijfers van de club') : here === 'handtekening' ? $t('Mijn handtekening') : here.startsWith('overzicht-') ? $t('Overzicht') : start.parts.find((p) => p.part === here)?.label || $t('Club'))
		nav.classList.remove('open')
		const full = start.parts.length + (start.admin ? 1 : 0) + (hasDoor() ? 1 : 0) > 1
		list.append($langs(h), h('div', { class: 'ttc-in-app' }, !roles.length && h('a', { href: `${base}/mijn#lid` }, icon('player'), $t('Mijn eigen pagina')), h('a', { class: 'ttc-out', href: OC.generateUrl('/').replace(/index\.php\/$/, '') }, icon('menu'), $t('Naar Nextcloud'))))
		nav.replaceChildren(...[ways(), full && toggle, full && list, !full && start.parts.length > 0 && $langs(h)].filter(Boolean))
		nav.hidden = !nav.firstChild
	}

	// --- points of attention ---
	const issueCard = (i, field, refresh) => {
		const settle = (take) => async () => { await api('POST', 'issue/' + i.id, { take }); await refresh() }
		const name = i.title || $t('Zonder naam')
		const label = field?.label || i.field
		let text, buttons
		if (i.kind === 'decide') {
			text = $t`${label} is aan beide kanten gewijzigd. Zolang niemand kiest, houdt elke kant zijn eigen bedrag.`
			buttons = [btn($t`Nextcloud: ${short(field, i.cloud)}`, settle('cloud')), btn($t`App: ${short(field, i.app)}`, settle('app'))]
		} else if (i.kind === 'double') {
			const other = i.winner === 'cloud' ? 'app' : 'cloud'
			text = $t`${label} is aan beide kanten gewijzigd. De laatste wijziging telt: ${short(field, i[i.winner])} (uit ${i.winner === 'cloud' ? $t('Nextcloud') : $t('de app')}).`
			buttons = [btn($t('In orde'), settle('keep')), btn($t`Toch ${short(field, i[other])} nemen`, settle(other))]
		} else if (i.kind === 'refused') {
			text = $t`De app aanvaardt deze wijziging niet (${i.cloud}). Pas ze hier aan, dan wordt ze opnieuw verstuurd.`
			buttons = [btn($t('Gezien'), settle('keep'))]
		} else {
			text = i.winner === 'cloud' ? $t('Gewist in de app, maar hier intussen gewijzigd. Het is daarom bewaard.') : $t('Hier gewist, maar in de app intussen gewijzigd. Het is daarom teruggezet.')
			buttons = [btn($t('In orde'), settle('keep'))]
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
			} else if (f.format === 'month') {
				el = h('select', {}, MONTHS.map((name, n) => h('option', { value: String(n + 1) }, name)))
				el.value = String(v ?? 7)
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
		const save = h('button', { type: 'submit', class: 'primary' }, $t('Bewaren'))
		const form = h('form', {},
			h('h3', {}, opt.title || (r ? show(asked[0], r.data[asked[0].name]) : $t('Nieuw'))),
			h('div', { class: 'ttc-grid' }, asked.map(field)),
			r && p.keep && r.data[p.keep] && h('p', { class: 'ttc-note' }, $t('Automatisch geboekt, vanuit een betaling, afschrift, nota of kassatelling. Alleen de categorie, het evenement en de link kun je wijzigen.')),
			r && h('p', { class: 'ttc-muted ttc-small' }, $t`Laatst gewijzigd door ${r.changed_by || $t('onbekend')}, ${when(r.changed_at)}`),
			p.write && viewOf(p).note && h('p', { class: 'ttc-muted ttc-small' }, viewOf(p).note),
			error,
			h('div', { class: 'ttc-row ttc-between' },
				h('div', { class: 'ttc-row' }, p.write && save, h('button', { type: 'button', onclick: () => dialog.close() }, p.write ? $t('Annuleren') : $t('Sluiten'))),
				r && p.write && !p.nodelete && !(p.keep && r.data[p.keep]) && btn($t('Wissen'), async () => {
					const wipe = async () => { await api('POST', `part/${p.part}/record/${r.id}/delete`); dialog.close(); await (opt.deleted || done)() }
					if (!p.forget) return wipe()
					ask($t('Voorgoed wissen?'), h('p', {}, viewOf(p).wipe || $t('Dit komt niet in de prullenbak en kan niet terug.')), [[$t('Voorgoed wissen'), wipe, 'error']])
				}, 'error')))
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
						v = cents(v, f.label, f.min < 0)
					}
					if (v !== String(was ?? '')) values[f.name] = v
				}
				const saved = !r || Object.keys(values).length ? await (opt.save || ((v) => api('POST', `part/${p.part}/record`, { id: r?.id ?? null, values: v })))(values) : r
				dialog.close()
				await (opt.saved ? opt.saved(saved.id) : done())
			} catch (err) { error.textContent = err.message }
			save.disabled = false
		})
		const dialog = h('dialog', { 'aria-label': r ? $t('Wijzigen') : $t('Nieuw') }, form)
		dialog.addEventListener('close', () => dialog.remove())
		main.append(dialog)
		dialog.showModal()
	}
	const onTheWay = (r) => r.waiting && h('span', { class: 'ttc-tag wait', title: $t('Nog niet in de app') }, $t('onderweg'))
	const child = (p, name) => { const c = p.children[name]; return c && { ...c, write: p.write && !c.readonly } }

	// --- how each part looks ---
	// columns: name of a field or [title, r => what to show, class]; sort: compares two records;
	// open: 'page' = its own page, else the form; form: extra for the form; filter: [label, r => hide it].
	const VIEWS = {
		material: { columns: ['name', 'category', 'quantity', 'location', 'bought_on', 'value_cents', 'condition'], sort: by((r) => r.data.category, (r) => r.data.name) },
		sponsor: {
			add: $t('Sponsor toevoegen'), open: 'page', sort: by((r) => (r.data.active ? 0 : 1), (r) => r.data.name),
			columns: (p) => ['name', 'contact', 'phone', [$t`Afspraak ${season()}`, (r) => deals(p, r).filter((d) => d.data.season === season() && d.data.status !== 'cancelled')
				.map((d) => h('div', {}, val(child(p, 'sponsor_deal'), d, 'amount_cents'), ' ', h('span', { class: 'ttc-muted ttc-small' }, val(child(p, 'sponsor_deal'), d, 'status'))))], 'active'],
			filter: [$t('Ook niet-actieve tonen'), (r) => !r.data.active],
			sum: (p) => {
				const all = (p.children.sponsor_deal?.records || []).filter((d) => d.data.season === season() && d.data.status !== 'cancelled')
				const total = (l) => euro(l.reduce((t, d) => t + (d.data.amount_cents || 0), 0))
				return $t`Seizoen ${season()}: ${total(all)} afgesproken of voorgesteld, ${total(all.filter((d) => d.data.status === 'paid'))} betaald`
			},
			page: (p, r, refresh) => {
				const c = child(p, 'sponsor_deal')
				const list = deals(p, r)
				return [facts(p, r, ['contact', 'email', 'phone', 'website', 'active', 'note']),
					c && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Afspraken per seizoen')),
						p.write && btn($t('Afspraak toevoegen'), async () => editor(c, null, refresh, { title: $t('Nieuwe afspraak'), set: { sponsor: r.id }, start: { season: season() } }))),
						table(c, list, ['season', 'amount_cents', 'status', 'in_kind', 'return_service', [$t('Contract'), (d) => d.data.contract_url ? h('a', { href: d.data.contract_url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, $t('Openen')) : '–']],
							(d) => editor(c, d, refresh), $t('Nog geen afspraken.')))]
			},
		},
		board_meeting: {
			add: $t('Vergadering toevoegen'), open: 'page', sort: by((r) => -Number((r.data.meeting_date || '').replace(/-/g, '')) + 99999999),
			columns: ['title', 'meeting_date', 'start_time', 'location', 'kind', [$t('Verslag'), (r) => r.data.minutes_approved ? $t('Goedgekeurd') : $t('Open')]],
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
						actions.replaceChildren(h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Acties uit deze vergadering')), a.write && btn($t('Actie toevoegen'), async () => editor(a, null, again, { title: $t('Nieuwe actie'), set: { meeting: r.id } }))),
							table(a, a.records.filter((x) => x.data.meeting === r.id).sort(VIEWS.board_action.sort), VIEWS.board_action.columns, (x) => editor(a, x, again), $t('Nog geen acties.')))
					}
					const again = async () => { await draw(); api('POST', 'part/board_action/sync').then(draw).catch(() => {}) }
					draw().catch(() => actions.remove())
				}
				return [facts(p, r, ['meeting_date', 'start_time', 'location', 'kind', 'minutes_approved']),
					points && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Dagorde en beslissingen')),
						p.write && btn($t('Agendapunt toevoegen'), async () => editor(points, null, refresh, { title: $t('Nieuw agendapunt'), set: { meeting: r.id, sort: Math.max(0, ...agenda.map((x) => x.data.sort)) + 1 } }))),
						agenda.length ? h('ol', { class: 'ttc-agenda' }, agenda.map((x, n) => h('li', {}, h('button', { type: 'button', onclick: () => editor(points, x, refresh, { hide: ['sort'] }) },
							h('span', {}, h('strong', {}, `${n + 1}. ${x.data.title}`), x.data.presenter && h('span', { class: 'ttc-muted ttc-small' }, ` · ${x.data.presenter}`), ' ', onTheWay(x)),
							h('span', { class: 'ttc-text' + (x.data.decision ? '' : ' ttc-muted') }, x.data.decision || (p.write ? $t('Beslissing toevoegen') : $t('Nog geen beslissing'))))))) : h('p', { class: 'ttc-muted' }, $t('Nog geen agendapunten.'))),
					there && h('section', { class: 'ttc-card' }, h('h3', {}, $t('Aanwezigheid')), people.length
						? h('div', { class: 'ttc-access' }, people.filter(([id, name]) => known.has(id) || !/\(niet meer/.test(name)).map(([id, name]) => presence(id, name)))
						: h('p', { class: 'ttc-muted' }, start.alone ? $t('Zet op de ledenkaart van elk bestuurslid “Bestuurslid” aan. Dan staan ze hier.') : $t('Geef de bestuursleden eerst hun functie in de app. Dan staan ze hier.'))),
					more.invites(p, r, refresh),
					events1.documents('meeting', r, `${r.data.title} ${r.data.meeting_date}`, `${r.data.meeting_date} ${r.data.title}`, p.write),
					actions,
					h('section', { class: 'ttc-card' }, h('h3', {}, $t('Algemeen verslag')), h('p', { class: 'ttc-text' + (r.data.notes ? '' : ' ttc-muted') }, r.data.notes || $t('Nog geen verslag.')))]
			},
		},
		board_action: {
			add: $t('Actie toevoegen'), sort: by((r) => ({ open: 0, busy: 0, done: 1 })[r.data.status], (r) => r.data.due_date, (r) => r.data.title),
			columns: ['title', [$t('Wie'), (r) => r.data.owner || '–'], [$t('Tegen'), (r) => {
				const f = { type: 'date' }
				return r.data.due_date && r.data.due_date < today() && r.data.status !== 'done' ? h('span', { class: 'ttc-late' }, show(f, r.data.due_date) + $t(' (te laat)')) : show(f, r.data.due_date)
			}], 'status'],
			filter: [$t('Ook afgewerkte tonen'), (r) => r.data.status === 'done'],
		},
		club_activity: {
			add: $t('Activiteit toevoegen'), open: 'page', sort: by((r) => r.data.starts_on, (r) => r.data.title),
			note: $t('Met het vinkje "Tonen op de openbare clubpagina" staat de activiteit ook op de website, bij de evenementen. Titel, datum, uur, plaats en uitleg zijn dan voor iedereen te lezen.'),
			columns: ['title', [$t('Wanneer'), (r) => show({ type: 'date' }, r.data.starts_on) + (r.data.every_weeks ? (r.data.every_weeks === 1 ? $t(', elke week') : $t`, om de ${r.data.every_weeks} weken`) + (r.data.ends_on ? $t(' tot ') + show({ type: 'date' }, r.data.ends_on) : '') : '')],
				[$t('Uur'), (r) => [r.data.start_time, r.data.end_time].filter(Boolean).join('–') || '–'], 'location', [$t('Openbaar'), (r) => r.data.public ? $t('Ja') : $t('Nee')]],
			page: (p, r, refresh) => {
				const set = child(p, 'activity_open'), signed = child(p, 'activity_signup')
				const now = set?.records.find((x) => x.data.activity === r.id), list = (signed?.records || []).filter((x) => x.data.activity === r.id).sort(by((x) => x.data.name))
				const total = list.reduce((t, x) => t + x.data.people, 0)
				return [facts(p, r, ['starts_on', 'ends_on', 'start_time', 'end_time', 'location', 'public', 'details'].filter((n) => r.data[n] !== null)),
					set && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Inschrijvingen')), !r.data.every_weeks && h('div', { class: 'ttc-row' },
						list.length > 0 && btn($t('Lijst voor Excel'), async () => download($t`inschrijvingen-${r.data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`, [[$t('Naam'), $t('Aantal personen'), $t('Antwoord')], ...list.map((x) => [x.data.name, x.data.people, x.data.answer || ''])])),
						set.write && btn(now ? $t('Instellingen') : $t('Inschrijven openen'), async () => editor(set, now || null, refresh, { title: $t('Inschrijven'), ...(now ? {} : { set: { activity: r.id } }) }), now ? '' : 'primary'))),
						r.data.every_weeks ? h('p', { class: 'ttc-muted' }, $t('Voor een activiteit die terugkomt, kunnen leden zich niet inschrijven.'))
							: now ? [h('p', { class: 'ttc-muted', style: 'margin-bottom:10px' }, [now.data.open && (now.data.until ?? r.data.starts_on) >= today() ? $t('Open') : $t('Gesloten'), now.data.until && $t`tot en met ${show({ type: 'date' }, now.data.until)}`, `${total} ${total === 1 ? $t('persoon') : $t('personen')}` + (now.data.places ? $t` van ${now.data.places} plaatsen` : '')].filter(Boolean).join(' · ')),
								table(signed, list, ['name', 'people', 'answer'], (x) => editor(signed, x, refresh, { title: x.data.name, hide: ['name'] }), $t('Nog niemand.'))]
								: h('p', { class: 'ttc-muted' }, $t('Leden kunnen zich nog niet inschrijven. Ze zien de activiteit wel in hun agenda.')))]
			},
			filter: [$t('Ook voorbije tonen'), (r) => (r.data.every_weeks ? r.data.ends_on ?? '9999' : r.data.ends_on ?? r.data.starts_on) < today()],
		},
		volunteer_event: {
			add: $t('Evenement toevoegen'), open: 'page', sort: by((r) => (r.data.template ? 1 : 0), (r) => r.data.starts_on), hideNew: ['eval_strengths', 'eval_improvements'],
			columns: (p) => ['title', [$t('Wanneer'), (r) => r.data.template ? $t('Sjabloon') : period(r)], [$t('Helpers'), (r) => { const c = helpers(p, r); return c.needed ? $t`${c.filled} van ${c.needed}` : '–' }], [$t('Inschrijven'), (r) => r.data.registration_open ? $t('Open') : $t('Gesloten')]],
			filter: [$t('Ook voorbije en sjablonen tonen'), (r) => r.data.template || (r.data.ends_on ?? r.data.starts_on) < today()],
			quick: (p, r) => p.write && btn(r.data.template ? $t('Nieuw evenement hieruit') : $t('Kopie voor een nieuwe datum'), async () => events1.copy(r), r.data.template ? 'primary' : ''),
			page: (p, r, refresh) => {
				const of = (name) => (p.children[name]?.records || []).filter((x) => x.data.event === r.id)
				const slot = child(p, 'volunteer_slot'), task = child(p, 'volunteer_task'), need = child(p, 'volunteer_need'), todo = child(p, 'volunteer_todo'), menu = child(p, 'event_menu_item'), shift = child(p, 'event_order_shift')
				const slots = of('volunteer_slot').sort(by((x) => x.data.day, (x) => x.data.starts_at))
				const tasks = of('volunteer_task').sort((a, b) => a.data.sort - b.data.sort)
				const count = helpers(p, r)
				const day = (d) => new Intl.DateTimeFormat($loc, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
				const cell = (s, t) => {
					const n = of('volunteer_need').find((x) => x.data.slot === s.id && x.data.task === t.id)
					const who = of('volunteer_signup').filter((x) => x.data.slot === s.id && x.data.task === t.id)
					const input = h('input', { type: 'number', min: 0, max: 99, value: n ? String(n.data.needed) : '', disabled: !p.write, 'aria-label': $t`Aantal helpers: ${t.data.name}, ${day(s.data.day)} ${s.data.starts_at}` })
					input.addEventListener('change', run(input, async () => {
						const v = Number(input.value || 0)
						if (v > 0) await api('POST', 'part/volunteer_need/record', { id: n?.id ?? null, values: { event: r.id, slot: s.id, task: t.id, needed: String(v) } })
						else if (n) await api('POST', `part/volunteer_need/record/${n.id}/delete`)
						await refresh()
					}))
					return h('td', {}, h('div', { class: 'ttc-need' }, input, n && h('span', { class: 'ttc-tag ' + (who.length >= n.data.needed ? 'ok' : 'wait') }, $t`${who.length} van ${n.data.needed}`)),
						who.map((x) => { const name = x.data.name + (x.data.guest ? $t(' (gast)') : ''); return h('div', { class: 'ttc-small' }, start.alone && p.write ? h('button', { type: 'button', class: 'ttc-plain', onclick: () => ask($t`${x.data.name} als helper weghalen?`, h('p', {}, `${t.data.name}, ${day(s.data.day)} ${s.data.starts_at}.`), [[$t('Weghalen'), async () => { await api('POST', `part/volunteer_signup/record/${x.id}/delete`); await refresh() }, 'error']]) }, name) : name) }),
						start.alone && p.write && n && btn('+', async () => addHelper(r, s, t, refresh), 'ttc-add'))
				}
				const late = (x) => x.data.status !== 'done' && due(r, x) < today() && !r.data.template
				return [facts(p, r, ['starts_on', 'ends_on', 'manager', 'registration_open', 'details']),
					slot && task && need && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Helpers') + (count.needed ? $t`: ${count.filled} van ${count.needed} plaatsen ingevuld` : '')),
						p.write && h('div', { class: 'ttc-row' }, btn($t('Tijdsblok toevoegen'), async () => editor(slot, null, refresh, { title: $t('Nieuw tijdsblok'), set: { event: r.id }, start: { day: r.data.starts_on } })),
							btn($t('Taak toevoegen'), async () => editor(task, null, refresh, { title: $t('Nieuwe taak'), set: { event: r.id, sort: Math.max(0, ...tasks.map((x) => x.data.sort)) + 1 } })))),
						slots.length || tasks.length ? h('div', { class: 'ttc-scroll' }, h('table', { class: 'ttc-roster' },
							h('thead', {}, h('tr', {}, h('th', {}, $t('Tijdsblok')), tasks.map((t) => h('th', {}, h('button', { type: 'button', class: 'ttc-plain', onclick: () => editor(task, t, refresh, { hide: ['sort'] }) }, t.data.name))))),
							h('tbody', {}, slots.map((s) => h('tr', {}, h('th', { scope: 'row' }, h('button', { type: 'button', class: 'ttc-plain', onclick: () => editor(slot, s, refresh) }, day(s.data.day), h('br'), `${s.data.starts_at}–${s.data.ends_at}`)), tasks.map((t) => cell(s, t)))))))
							: h('p', { class: 'ttc-muted' }, $t('Voeg eerst een tijdsblok en een taak toe.')),
						h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, start.alone ? $t('Vul per vakje in hoeveel helpers je nodig hebt. Met + schrijf je zelf iemand in. Tik op een naam om die weg te halen.') : $t('Vul per vakje in hoeveel helpers je nodig hebt. Helpers op een taak zetten doe je in de app.'))),
					more.calls(p, r, refresh),
					join.guests(p, r, refresh),
					todo && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Draaiboek')), p.write && btn($t('Punt toevoegen'), async () => editor(todo, null, refresh, { title: $t('Nieuw punt in het draaiboek'), set: { event: r.id } }))),
						table(todo, of('volunteer_todo').sort(by((x) => due(r, x), (x) => x.data.title)), ['title', [$t('Tegen'), (x) => h('span', { class: late(x) ? 'ttc-late' : null }, show({ type: 'date' }, due(r, x)) + (late(x) ? $t(' (te laat)') : ''))], [$t('Wie'), (x) => x.data.owner || '–'], 'status', 'note'],
							(x) => editor(todo, x, refresh), $t('Nog geen punten.'))),
					menu && shift && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Menu voor bestellingen')),
						p.write && h('div', { class: 'ttc-row' }, btn($t('Gerecht toevoegen'), async () => editor(menu, null, refresh, { title: $t('Nieuw gerecht'), set: { event: r.id }, hide: ['sort'] })), btn($t('Shift toevoegen'), async () => editor(shift, null, refresh, { title: $t('Nieuwe maaltijdshift'), set: { event: r.id }, hide: ['sort'] })))),
						table(menu, of('event_menu_item').sort((a, b) => a.data.sort - b.data.sort || a.data.name.localeCompare(b.data.name, 'nl')), ['name', 'price_cents', 'active'], (x) => editor(menu, x, refresh, { hide: ['sort'] }), $t('Nog geen gerechten.')),
						of('event_order_shift').length > 0 && h('div', { class: 'ttc-row', style: 'margin-top:12px' }, h('span', { class: 'ttc-muted' }, $t('Shiften:')), of('event_order_shift').sort((a, b) => a.data.sort - b.data.sort).map((x) => btn(x.data.label, async () => editor(shift, x, refresh, { hide: ['sort'] })))),
						h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, start.alone ? $t('Dit menu staat op het bestelformulier.') : $t('Dit menu staat op het bestelformulier. Een gerecht of shift wissen doe je in de app.'))),
					!r.data.template && orderCard(p, r, refresh),
					events1.budgetHere(p, r, refresh),
					!r.data.template && events1.documents('event', r, r.data.title, r.data.starts_on.slice(0, 4), p.write),
					h('section', { class: 'ttc-card' }, h('h3', {}, $t('Evaluatie')), h('dl', { class: 'ttc-facts ttc-wide' }, ['eval_strengths', 'eval_improvements', 'prev_strengths', 'prev_improvements'].map((n) => fieldOf(p, n))
						.filter((f) => f && (r.data[f.name] || !f.readonly)).map((f) => h('div', {}, h('dt', {}, f.label), h('dd', { class: 'ttc-text' }, show(f, r.data[f.name]))))))]
			},
		},
		event_order: {
			sort: by((r) => r.data.event_title, (r) => r.data.shift, (r) => r.data.name),
			columns: ['name', 'event_title', 'shift', [$t('Bestelling'), (r) => h('span', { class: 'ttc-text' }, r.data.items || '–')], 'total_cents', 'status', 'note'],
			filter: [$t('Ook geannuleerde tonen'), (r) => r.data.status === 'cancelled'],
			sum: (p) => {
				const real = p.records.filter((r) => r.data.status !== 'cancelled')
				const total = (f) => euro(real.reduce((t, r) => t + (f(r.data) || 0), 0))
				return $t`${real.length} bestellingen: ${total((d) => d.total_cents)} samen, ${total((d) => Math.max(0, d.total_cents - d.paid_cents))} nog te betalen`
			},
		},
		fin_category: { list: (...a) => books(...a) },
		board_calendar_item: { add: $t('Taak toevoegen'), columns: ['month', 'title', 'owner'], sort: by((r) => r.data.month, (r) => r.data.title) },
	}
	const deals = (p, r) => (p.children.sponsor_deal?.records || []).filter((d) => d.data.sponsor === r.id).sort((a, b) => b.data.season.localeCompare(a.data.season))
	const period = (r) => show({ type: 'date' }, r.data.starts_on) + (r.data.ends_on && r.data.ends_on !== r.data.starts_on ? $t(' tot ') + show({ type: 'date' }, r.data.ends_on) : '')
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
	/** The accounts, and the categories of income, for who does the bookkeeping. */
	const money = async () => {
		const none = { write: false, accounts: [], cats: [] }
		if (start.parts.find((x) => x.part === 'fin_category')?.level !== 'write') return none
		const m = await api('GET', 'part/fin_category').catch(() => null)
		return m ? { write: true, accounts: accountsOf(m).map((x) => [x.id, x.name]), cats: m.records.filter((c) => c.data.kind === 'income').sort(by((c) => c.data.name)).map((c) => [c.id, c.data.name]) } : none
	}
	// The orders of an event; who may do the bookkeeping books a payment at once.
	const orderCard = (p, r, refresh) => {
		const box = h('div')
		const draw = (m) => { const c = more.orders(p, r, refresh, m); c ? box.replaceChildren(c) : box.remove() }
		money().then(draw)
		return box
	}
	// A helper that the board signs up: a member from the list, or just a name.
	const addHelper = async (r, s, t, refresh) => {
		const people = start.parts.some((x) => x.part === 'player') ? (await api('GET', 'part/player')).records.filter((m) => m.data.active).map((m) => [m.id, `${m.data.first_name} ${m.data.last_name}`]).sort(by((m) => m[1])) : []
		const name = h('input', { type: 'text', maxlength: 120, list: 'ttc-people', autocomplete: 'off' })
		ask($t`Helper voor ${t.data.name}`, [h('label', {}, people.length ? $t('Kies een lid of typ een naam') : $t('Naam'), name), h('datalist', { id: 'ttc-people' }, people.map((m) => h('option', { value: m[1] })))], [[$t('Inschrijven'), async () => {
			const text = name.value.trim(), known = people.find((m) => m[1].toLowerCase() === text.toLowerCase())
			await api('POST', 'part/volunteer_signup/record', { id: null, values: { event: r.id, slot: s.id, task: t.id, name: text, guest: people.length > 0 && !known, player: known?.[0] ?? null } })
			await refresh()
		}, 'primary']])
	}
	// --- bookkeeping: one book year, with the budget, the journal, the bank, expense notes and the till ---
	let bookYear = null, calendar = false
	let again = null
	let reading = null // the statement being looked at: per account its lines, with what to do with them
	let allEntries = false
	let events = null
	let orders = null
	// A form in a window: act = [text, async () => what to do, class]; the window closes when it worked.
	const ask = (title, content, acts) => {
		const error = h('p', { class: 'ttc-error', role: 'alert' })
		const buttons = acts.filter(Boolean).map(([text, f, cls]) => {
			const b = h('button', { type: 'button', class: cls }, text)
			b.addEventListener('click', async () => {
				error.textContent = ''
				b.disabled = true
				try { if (await f() !== false) dialog.close() } catch (e) { error.textContent = e.message }
				b.disabled = false
			})
			return b
		})
		const dialog = h('dialog', { 'aria-label': title }, h('form', { onsubmit: (e) => e.preventDefault() }, h('h3', {}, title), content, error, h('div', { class: 'ttc-row' }, buttons, h('button', { type: 'button', onclick: () => dialog.close() }, $t('Sluiten')))))
		dialog.addEventListener('close', () => dialog.remove())
		main.append(dialog)
		dialog.showModal()
	}
	const choose = (options, value) => { const s = h('select', {}, h('option', { value: '' }, '–'), options.map(([id, name]) => h('option', { value: id }, name))); s.value = value ?? ''; return s }
	const COINS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5]
	const counted = (text) => (text || '').split(' ').filter(Boolean).reduce((t, x) => { const [d, n] = x.split('x').map(Number); return t + d * n }, 0)
	const readFile = async (file) => {
		if (file.size > 2000000) throw new Error($t('Dit bestand is te groot.'))
		const buf = await file.arrayBuffer()
		const text = new TextDecoder('utf-8').decode(buf)
		return text.includes('\ufffd') ? new TextDecoder('windows-1252').decode(buf) : text // some banks still use the old one
	}
	// A file for Excel, as rows of cells.
	const parseCsv = (text) => {
		const line1 = text.split('\n', 1)[0]
		const sep = line1.split(';').length >= line1.split(',').length ? ';' : ','
		const rows = [[]]
		let cell = '', quoted = false
		for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
			const c = text[i]
			if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++ } else quoted = false }
			else if (c === '"') quoted = true
			else if (c === sep) { rows.at(-1).push(cell); cell = '' }
			else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]) }
			else if (c !== '\r') cell += c
		}
		rows.at(-1).push(cell)
		return rows.map((r) => r.map((x) => x.trim().replace(/^'(?=[=+\-@])/, ''))).filter((r) => r.some(Boolean))
	}
	const journalRows = (text, names = {}) => {
		const [head, ...rows] = parseCsv(text)
		const at = Object.fromEntries((head || []).map((x, i) => [x.toLowerCase(), i]))
		for (const x of ['Datum', 'Omschrijving', 'Inkomst', 'Uitgave']) if (!(x.toLowerCase() in at)) throw new Error($t`De kolom “${x}” ontbreekt in dit bestand.`)
		return rows.filter((r) => r[at.datum] || (r[at.omschrijving] || '').toLowerCase() !== 'totaal').map((r, i) => {
			const get = (x) => r[at[x]] || ''
			const d = get('datum').match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
			return { date: d ? `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : get('datum'), description: get('omschrijving'), category: get('categorie'),
				account: ((x) => { const id = { '': 'bank', bank: 'bank', kas: 'cash', cash: 'cash', ...names }[x.toLowerCase()]; if (!id) throw new Error($t`Boeking ${i + 1}: de rekening “${x}” kan hier niet ingelezen worden. Enkel boekingen van de gewone bankrekening en de kas.`); return id })(get('rekening')), income: cents(get('inkomst'), $t`Inkomst van boeking ${i + 1}`), expense: cents(get('uitgave'), $t`Uitgave van boeking ${i + 1}`) }
		})
	}
	const download = (name, rows) => {
		// A text that begins like a formula stays a text.
		const cell = (v) => { const t = typeof v === 'number' ? (v / 100).toFixed(2).replace('.', ',') : String(v ?? '').replace(/^([=+\-@\t\r])/, "'$1"); return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
		const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' })), download: name })
		a.click()
		setTimeout(() => URL.revokeObjectURL(a.href), 10000)
	}
	// Where the money is: the two accounts the app knows, and those that are only here. at(day) = what is on it when that day begins.
	const accountsOf = (p) => {
		const of = (name) => p.children[name]?.records || [], set = of('fin_setting')[0]?.data || {}
		const signed = (t, e) => t + (e.data.kind === 'income' ? 1 : -1) * e.data.amount_cents
		const main = (id, name) => {
			const rec = of('fin_account').find((r) => r.data.journal === id), mine = of('fin_entry').filter((e) => e.data.account === id)
			const later = id === 'cash' && rec?.data.start_on ? rec.data : null
			return { id, rec, name: rec?.data.name || name, bank: rec?.data.bank, used: id === 'bank' || !!rec || mine.length > 0 || !!set.opening_cash_cents, start_on: later?.start_on, start: later?.start_cents || 0,
				at: (day = '9999') => mine.filter((e) => e.data.entry_date < day).reduce(signed, (set[`opening_${id}_cents`] || 0) + (later && later.start_on <= day ? later.start_cents || 0 : 0)) }
		}
		const own = of('fin_account').filter((r) => r.data.journal === 'own').sort(by((r) => r.data.name)).map((rec) => ({ id: rec.id, rec, name: rec.data.name, bank: rec.data.bank, used: true, own: true, start_on: rec.data.start_on, start: rec.data.start_cents || 0,
			at: (day = '9999') => rec.data.start_on > day ? 0 : of('fin_move').filter((e) => e.data.account === rec.id && e.data.entry_date >= rec.data.start_on && e.data.entry_date < day).reduce(signed, rec.data.start_cents || 0) }))
		return [main('bank', $t('Bank')), main('cash', $t('Kas')), ...own].filter((x) => x.used)
	}
	// The lines of the annual report in the treasurer's order: the name on paper, then the categories that go with it.
	const REPORT = [['Drank'], ['Bank', 'bankkosten'], ['Lidgeld en verzekering', 'lidgeld & verzekering', 'lidgeld'], ['Lokalen'], ['Investeringen materiaal', 'investeringen', 'materiaal leden', 'materiaal'], ['Kledij'], ['Evenementen allerlei', 'evenementen'],
		['Spaghetti-dag', 'spaghetti-avond', 'spaghettidag'], ['Secretariaat'], ['Subsidie', 'subsidies'], ['Sponsoring'], ['Transfer'], ['TTLK (Limburgse federatie)', 'ttlk'], ['VTTL']]
	const books = (p, refresh, redraw, above = []) => {
		const kid = (name) => p.children[name]?.records || []
		const setting = kid('fin_setting')[0]?.data
		const month = setting?.year_start_month || 7
		const [y, m] = today().split('-').map(Number)
		const year = bookYear ?? (m >= month ? y : y - 1)
		const first = (n) => `${n}-${String(month).padStart(2, '0')}-01`
		const from = first(year)
		const until = first(year + 1)
		const name = (n) => month === 1 ? String(n) : `${n}-${n + 1}`
		const entry = child(p, 'fin_entry'), budget = child(p, 'fin_budget'), claim = child(p, 'expense_claim'), till = child(p, 'till_count'), bank = child(p, 'bank_line'), start0 = child(p, 'fin_setting')
		if (!entry || !budget) return []
		// Which events (and orders) there are, for who may see them.
		if (events === null) {
			events = []
			orders = []
			const again = () => { if (!main.querySelector('dialog')) redraw() }
			if (start.parts.some((x) => x.part === 'volunteer_event')) api('GET', 'part/volunteer_event').then((d) => { events = d.records.filter((r) => !r.data.template).sort((a, b) => b.data.starts_on.localeCompare(a.data.starts_on)); again() }).catch(() => {})
			if (start.parts.some((x) => x.part === 'event_order')) api('GET', 'part/event_order').then((d) => { orders = d.records.filter((r) => r.data.status !== 'cancelled'); again() }).catch(() => {})
		}
		const cats = [...p.records].sort(by((r) => (r.data.kind === 'income' ? 0 : 1), (r) => String(r.data.sort).padStart(6, '0'), (r) => r.data.name))
		const eventRefs = events.map((e) => [e.id, e.data.title])
		const refs = { category: cats.map((c) => [c.id, `${val(p, c, 'kind')}: ${c.data.name}`]), ...(events.length ? { event: eventRefs } : {}) }
		const catsOf = (kind) => cats.filter((c) => c.data.kind === kind).map((c) => [c.id, c.data.name])
		const signed = (e) => (e.data.kind === 'income' ? 1 : -1) * e.data.amount_cents
		const accounts = accountsOf(p), accountName = (e) => accounts.find((x) => x.id === e.data.account)?.name || '–'
		const holder = child(p, 'fin_account'), move = child(p, 'fin_move'), more1 = !!holder?.records.length
		const entries = [...kid('fin_entry'), ...kid('fin_move').map((e) => ({ ...e, own: true }))]
		const inYear = entries.filter((e) => e.data.entry_date >= from && e.data.entry_date < until)
		const total = (list, f) => list.reduce((t, x) => t + f(x), 0)
		const known = new Map(cats.map((c) => [c.id, c.data.name]))
		const spent = (id) => total(inYear.filter((e) => e.data.category === id), (e) => e.data.amount_cents)
		const loose = (kind) => total(inYear.filter((e) => e.data.kind === kind && !known.has(e.data.category)), (e) => e.data.amount_cents)
		const all = (kind) => total(cats.filter((c) => c.data.kind === kind), (c) => spent(c.id)) + loose(kind)
		const plan = (c) => kid('fin_budget').find((b) => b.data.category === c.id && b.data.year === year)
		const amount = (c, write = p.write) => {
			const b = plan(c)
			if (!write) return b ? euro(b.data.amount_cents) : '–'
			const input = h('input', { inputmode: 'decimal', value: b ? (b.data.amount_cents / 100).toFixed(2).replace('.', ',') : '', placeholder: '–', 'aria-label': $t`Begroot: ${c.data.name}` })
			input.addEventListener('change', run(input, async () => {
				const v = cents(input.value, $t('Begroot'))
				if (v !== '') await api('POST', 'part/fin_budget/record', { id: b?.id ?? null, values: { ...(b ? {} : { category: c.id, year: String(year) }), amount_cents: v } })
				else if (b) await api('POST', `part/fin_budget/record/${b.id}/delete`)
				await refresh()
			}))
			return h('span', { class: 'ttc-amount' }, input)
		}
		// How far a category is, against its budget.
		const bar = (c) => { const b = plan(c)?.data.amount_cents; return b > 0 && h('div', { class: 'ttc-bar' + (c.data.kind === 'expense' && spent(c.id) > b ? ' over' : ''), role: 'img', 'aria-label': $t`${Math.round(100 * spent(c.id) / b)}% van begroot` }, h('i', { style: `width:${Math.min(100, Math.max(0, 100 * spent(c.id) / b)).toFixed(1)}%` })) }
		const side = (kind, title, write = p.write) => h('section', { class: 'ttc-card' }, h('h3', {}, title), h('table', {},
			h('thead', {}, h('tr', {}, h('th', {}, $t('Categorie')), h('th', { class: 'num' }, $t('Begroot')), h('th', { class: 'num' }, $t('Werkelijk')))),
			h('tbody', {}, cats.filter((c) => c.data.kind === kind).map((c) => h('tr', {}, h('td', {}, write ? h('button', { type: 'button', class: 'ttc-plain', onclick: () => editor(p, c, refresh) }, c.data.name) : c.data.name, ' ', onTheWay(c), bar(c), events1.hint(p, events, year, c, plan(c)?.data.amount_cents)), h('td', { class: 'num' }, amount(c, write)),
				h('td', { class: 'num' + (kind === 'expense' && plan(c) && spent(c.id) > plan(c).data.amount_cents ? ' ttc-late' : '') }, euro(spent(c.id))))),
				loose(kind) > 0 && h('tr', {}, h('td', { class: 'ttc-muted' }, $t('Zonder categorie')), h('td'), h('td', { class: 'num' }, euro(loose(kind)))),
				h('tr', { class: 'ttc-total' }, h('td', {}, $t('Totaal')), h('td', { class: 'num' }, euro(total(cats.filter((c) => c.data.kind === kind), (c) => plan(c)?.data.amount_cents || 0))), h('td', { class: 'num' }, euro(all(kind)))))))
		const eventOf = (e) => events.find((x) => x.id === e.data.event)?.data.title
		const plus = (e) => h('span', { class: e.data.kind === 'income' ? 'ttc-in' : null }, (e.data.kind === 'income' ? '+ ' : '− ') + euro(e.data.amount_cents))
		const columns = [[$t('Omschrijving'), (e) => [e.data.description, h('span', { class: 'ttc-phone ttc-muted ttc-small' }, val(entry, e, 'entry_date'))]], [$t('Datum'), (e) => val(entry, e, 'entry_date'), 'opt'], [$t('Categorie'), (e) => [known.get(e.data.category) || '–', eventOf(e) && h('div', { class: 'ttc-muted ttc-small' }, eventOf(e))], 'opt'], [$t('Rekening'), accountName, 'opt'], [$t('Bedrag'), plus, 'num']]
		// The form of a booking: the account is chosen by its name, and decides where the booking is kept.
		const named = (list) => ({ ...entry, fields: entry.fields.map((f) => f.name === 'account' ? { ...f, options: list.map((x) => [x.id, x.name]) } : f) })
		const known2 = [...accounts.filter((x) => !x.own), ...(accounts.some((x) => x.id === 'cash') ? [] : [{ id: 'cash', name: $t('Kas') }])]
		const editEntry = (e) => e.own ? editor(move, e, refresh, { refs, title: `${e.data.description} (${accountName(e)})`, save: (v) => { checkDay(accounts.find((x) => x.id === e.data.account), v.entry_date || e.data.entry_date); return api('POST', 'part/fin_move/record', { id: e.id, values: v }) } }) : editor(named(known2), e, refresh, { refs })
		const checkDay = (a, day) => { if (a?.own && day < a.start_on) throw new Error($t`${a.name} begint hier op ${show({ type: 'date' }, a.start_on)}. Kies een latere datum, of pas het beginsaldo aan.`) }
		const book = (v) => {
			const a = accounts.find((x) => x.id === v.account)
			checkDay(a, v.entry_date)
			return api('POST', a?.own ? 'part/fin_move/record' : 'part/fin_entry/record', { id: null, values: v })
		}
		const newEntry = () => editor(named([...known2, ...accounts.filter((x) => x.own)]), null, refresh, { title: $t('Nieuwe boeking'), refs, start: { entry_date: today() }, save: book })
		// Money from one account to another: a line on both.
		const between = (kind) => cats.find((c) => c.data.kind === kind && /transfer|overboeking/i.test(c.data.name))?.id || ''
		const halves = (from, to, date, amount, text) => [{ account: from.id, kind: 'expense', description: text || `Overboeking naar ${to.name}`, entry_date: date, amount_cents: amount, category: between('expense') }, { account: to.id, kind: 'income', description: text || `Overboeking van ${from.name}`, entry_date: date, amount_cents: amount, category: between('income') }]
		const transfer = () => {
			const pick = (v) => choose(accounts.map((x) => [x.id, x.name]), v), from = pick('bank'), to = pick(accounts.find((x) => x.own)?.id)
			const date = h('input', { type: 'date', value: today() }), amount = h('input', { inputmode: 'decimal', placeholder: '0,00' }), text = h('input', { type: 'text', maxlength: 300 })
			ask($t('Overboeking tussen je rekeningen'), [h('p', { class: 'ttc-muted ttc-small' }, $t('Dit komt als uitgave op de ene en als inkomst op de andere rekening. Staat de overboeking ook in een bankafschrift dat je inleest? Boek ze dan bij die regel van het afschrift, anders staat ze er twee keer.')),
				h('div', { class: 'ttc-grid' }, h('label', {}, $t('Van'), from), h('label', {}, $t('Naar'), to), h('label', {}, $t('Bedrag'), amount), h('label', {}, $t('Datum'), date), h('label', { class: 'wide' }, $t('Omschrijving'), text))],
			[[$t('Bewaren'), async () => {
				const a = accounts.find((x) => x.id === from.value), b = accounts.find((x) => x.id === to.value), v = cents(amount.value, $t('Bedrag'))
				if (!a || !b || a === b) throw new Error($t('Kies twee verschillende rekeningen.'))
				if (!(Number(v) > 0)) throw new Error($t('Vul het bedrag in.'))
				if (!date.value) throw new Error($t('Vul de datum in.'))
				checkDay(a, date.value); checkDay(b, date.value)
				const [one, two] = halves(a, b, date.value, v, text.value.trim())
				const first = await book(one)
				try { await book(two) } catch (e) { await api('POST', `part/${a.own ? 'fin_move' : 'fin_entry'}/record/${first.id}/delete`); throw e }
				await refresh()
			}, 'primary']])
		}
		const account = (x) => {
			const rec = x?.rec, id = x?.id
			const taken = accounts.some((q) => q.id === 'cash')
			const form = { ...holder, fields: holder.fields.map((f) => f.name === 'journal' ? { ...f, options: f.options.filter(([k]) => k === 'own' || (k === 'cash' && !taken)) } : f) }
			const fixed = rec ? rec.data.journal : id && id.length === 4 ? id : null
			editor(form, rec || null, refresh, { title: rec ? rec.data.name : x ? $t`${x.name}: naam en bank` : $t('Nieuwe rekening'), set: fixed && !rec ? { journal: fixed } : {}, hide: ['checked_on', 'checked_cents', ...(fixed ? ['journal'] : []), ...(fixed === 'bank' ? ['start_on', 'start_cents'] : [])], start: { start_on: from },
				save: (v) => {
					const now = { ...rec?.data, ...v }
					if (accounts.some((y) => y.rec?.id !== rec?.id && y.name.toLowerCase() === String(now.name).toLowerCase())) throw new Error($t('Er is al een rekening met die naam.'))
					if (now.journal === 'own' && !now.start_on) throw new Error($t('Vul in op welke dag het beginsaldo geldt.'))
					if (now.journal === 'own' && kid('fin_move').some((e) => e.data.account === rec?.id && e.data.entry_date < now.start_on)) throw new Error($t('Er staan al boekingen van voor die dag op deze rekening.'))
					return api('POST', 'part/fin_account/record', { id: rec?.id ?? null, values: v })
				} })
		}
		// How an account compares with its last statement.
		const nextDay = (d) => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)
		const checked = (x) => {
			const d = x.rec?.data
			if (!d?.checked_on) return null
			const off = d.checked_cents - x.at(nextDay(d.checked_on)), on = show({ type: 'date' }, d.checked_on)
			return h('span', { class: 'ttc-under ttc-small ' + (off ? 'ttc-late' : 'ttc-muted') }, off ? $t`${euro(Math.abs(off))} ${off > 0 ? $t('minder') : $t('meer')} dan bij de bank op ${on}` : $t`gelijk met de bank op ${on}`)
		}
		const back = h('p', { class: 'ttc-back' }, h('a', { href: '#' + p.part }, '← ' + p.label))
		const print = btn($t('Afdrukken of als PDF bewaren'), async () => window.print())

		const turn = (n, text, label, as = name) => h('button', { type: 'button', 'aria-label': `${label}: ${as(n)}`, title: as(n), onclick: () => { bookYear = n; allEntries = false; redraw() } }, text)

		// The year on one page, for the general assembly: laid out like the sheet the treasurer always made.
		// Per book year, or from January to December: each booking has its day, so both follow from the same bookings.
		const perYear = calendar && month !== 1
		const reportOf = (from, until, name) => {
			const inYear = entries.filter((e) => e.data.entry_date >= from && e.data.entry_date < until), foot = perYear ? 'foot_year' : 'foot'
			const notes = kid('fin_report').sort((a, b) => b.data.year - a.data.year)
			const own = notes.find((r) => r.data.year === year), like = own || notes.find((r) => r.data.year < year) || notes[0]
			const top = own?.data || { ...like?.data, [foot]: null }
			// An account that is followed from a day in this year comes in with what was on it that day.
			const start1 = total(accounts, (x) => x.at(from) + (x.start_on > from && x.start_on <= until ? x.start : 0)), end1 = total(accounts, (x) => x.at(until))
			const names = new Map(cats.map((c) => [c.id, c.data.name.trim().toLowerCase()]))
			const taken = new Set(REPORT.flatMap(([label, ...from]) => [label.toLowerCase(), ...from]))
			const sums = (test) => ['income', 'expense'].map((kind) => total(inYear.filter((e) => e.data.kind === kind && test(names.get(e.data.category))), (e) => e.data.amount_cents))
			const rest = [...new Map(cats.map((c) => [c.data.name.trim().toLowerCase(), c.data.name.trim()])).entries()].filter(([n]) => !taken.has(n)).sort((a, b) => a[1].localeCompare(b[1], 'nl'))
			const rows = [...REPORT.map(([label, ...from]) => [$t(label), ...sums((n) => n === label.toLowerCase() || from.includes(n))]),
				...[...rest.map(([n, label]) => [label, ...sums((x) => x === n)]), [$t('Zonder categorie'), ...sums((n) => n === undefined)]].filter((r) => r[1] || r[2])]
			const num = (c) => new Intl.NumberFormat('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((c || 0) / 100)
			const cell = (v) => h('td', { class: 'num' }, v === null ? '' : num(v))
			const row = (label, i, o, d, cls) => h('tr', { class: cls }, h('th', { scope: 'row' }, label), cell(i), cell(o), cell(d))
			const sumIn = total(rows, (r) => r[1]), sumOut = total(rows, (r) => r[2])
			const owned = accounts.filter((x) => !(x.start_on > until)).map((x) => [x.name, x.at(until)])
			const lined = (t) => (t || '').split('\n').map((x) => h('span', {}, x))
			const about = child(p, 'fin_report')
			const fillIn = () => {
				const field = (name, value, rows) => rows ? h('textarea', { rows, maxlength: fieldOf(about, name).max }, value || '') : h('input', { type: 'text', maxlength: fieldOf(about, name).max, value: value || '' })
				const f = { club: field('club', top.club, 2), account: field('account', top.account, 2), mark: field('mark', top.mark), [foot]: field(foot, top[foot]) }
				ask($t`Jaarverslag ${name(year)}: tekst op het blad`, [
					h('div', { class: 'ttc-grid' }, Object.entries(f).map(([k, el]) => h('label', {}, fieldOf(about, k).label, el)))],
				[[$t('Bewaren'), async () => {
					await api('POST', 'part/fin_report/record', { id: own?.id ?? null, values: { ...(own ? {} : { year: String(year) }), ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()])) } })
					await refresh()
				}, 'primary']])
			}
			return [back, h('div', { class: 'ttc-row ttc-between ttc-head' }, h('h2', {}, $t`Jaarverslag ${name(year)}`), h('div', { class: 'ttc-row' }, about?.write && btn($t('Tekst op het blad'), async () => fillIn()), print)),
				h('div', { class: 'ttc-row ttc-screen' }, month !== 1 && h('div', { class: 'ttc-segment two', role: 'group', 'aria-label': $t('Periode') }, [[false, $t('Per seizoen')], [true, $t('Per kalenderjaar')]].map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(perYear === v), onclick: () => { calendar = v; redraw() } }, text))),
					h('div', { class: 'ttc-year', role: 'group', 'aria-label': $t('Jaar') }, turn(year - 1, '‹', $t('Vorig jaar'), name), h('strong', {}, name(year)), turn(year + 1, '›', $t('Volgend jaar'), name))),
				h('article', { class: 'ttc-paper' },
					(top.club || top.account || top.mark) && h('header', {}, h('p', {}, lined(top.club)), h('p', {}, lined(top.account)), h('p', {}, lined(top.mark))),
					h('h3', {}, $t`Inkomsten - uitgaven ${name(year)}`),
					h('div', { class: 'ttc-wide' }, h('table', {}, h('thead', {}, h('tr', {}, h('td'), h('th', { class: 'num', scope: 'col' }, $t('inkomsten')), h('th', { class: 'num', scope: 'col' }, $t('uitgaven')), h('th', { class: 'num', scope: 'col' }, $t('verschil')))),
						h('tbody', {}, rows.map(([label, i, o]) => row(label, i, -o, i - o)),
							row($t`overdracht ${name(year - 1)}`, start1, null, null, 'gap'), row($t`overdracht ${name(year + 1)}`, null, -end1, sumIn - sumOut),
							row('TOTAAL', sumIn + start1, -sumOut - end1, sumIn + start1 - sumOut - end1, 'sum')))),
					h('div', { class: 'ttc-owned' }, h('strong', {}, $t('tegoeden')), h('table', {}, h('tbody', {}, owned.map(([n, v]) => h('tr', {}, h('td', {}, n), cell(v))), h('tr', { class: 'sum' }, h('td', {}, 'TOTAAL'), cell(total(owned, (x) => x[1])))))),
					top[foot] && h('footer', {}, top[foot]))]
		}
		if (sub() === 'jaarverslag') return perYear ? reportOf(`${year}-01-01`, `${year + 1}-01-01`, String) : reportOf(from, until, name)
		// What one event brought in and cost.
		const eventId = (sub() || '').startsWith('evenement-') ? sub().slice(10) : null
		if (eventId) {
			const mine = entries.filter((e) => e.data.event === eventId).sort(by((e) => e.data.entry_date))
			const sum = (kind) => total(mine.filter((e) => e.data.kind === kind), (e) => e.data.amount_cents)
			const open = total(orders.filter((o) => o.data.event === eventId), (o) => Math.max(0, o.data.total_cents - o.data.paid_cents))
			const fact = (label, v) => h('div', {}, h('dt', {}, label), h('dd', {}, euro(v)))
			return [back, h('div', { class: 'ttc-row ttc-between ttc-head' }, h('h2', {}, $t`Afrekening: ${events.find((e) => e.id === eventId)?.data.title || $t('evenement')}`), print),
				h('section', { class: 'ttc-card' }, h('dl', { class: 'ttc-facts' }, fact($t('Inkomsten'), sum('income')), fact($t('Uitgaven'), sum('expense')), fact($t('Resultaat'), sum('income') - sum('expense')), open > 0 && fact($t('Bestellingen nog te betalen'), open))),
				...[events.find((e) => e.id === eventId)].filter(Boolean).map((e) => events1.budget(p, e, events, [], refresh)).filter(Boolean),
				h('section', { class: 'ttc-card' }, h('h3', {}, $t('Boekingen')), table(entry, mine, columns, editEntry, $t('Nog geen boekingen voor dit evenement.')))]
		}

		// A line of the bank: book it, leave it out, or undo that.
		const settleLine = (l) => {
			const cat = choose(catsOf(l.data.amount_cents > 0 ? 'income' : 'expense'), l.data.category)
			const text = h('input', { type: 'text', maxlength: 300, value: '', placeholder: [l.data.counterparty, l.data.message].filter(Boolean).join(' - ').slice(0, 300) })
			const set = (values) => async () => { await api('POST', 'part/bank_line/record', { id: l.id, values }); await refresh() }
			const open = l.data.status === 'open', others = accounts.filter((x) => x.id !== 'bank'), other = choose(others.map((x) => [x.id, x.name]))
			const mirrored = async () => {
				const x = others.find((y) => y.id === other.value), main = accounts[0], into = l.data.amount_cents > 0
				if (!x) return set({ status: 'booked', category: cat.value, description: text.value })()
				checkDay(x, l.data.booked_on)
				const [one, two] = halves(into ? x : main, into ? main : x, l.data.booked_on, String(Math.abs(l.data.amount_cents)), text.value.trim())
				const mine = into ? two : one
				const first = await book(into ? one : two)
				try { await set({ status: 'booked', category: cat.value || mine.category, description: mine.description })() } catch (e) { await api('POST', `part/${x.own ? 'fin_move' : 'fin_entry'}/record/${first.id}/delete`); throw e }
			}
			ask(`${l.data.counterparty || $t('Onbekend')}: ${euro(l.data.amount_cents)}`, [
				h('p', { class: 'ttc-muted' }, [val(bank, l, 'booked_on'), l.data.message, !open && val(bank, l, 'status')].filter(Boolean).join(' · ')),
				open && bank.write && h('div', { class: 'ttc-grid' }, h('label', {}, $t('Categorie'), cat), h('label', {}, $t('Omschrijving in het dagboek'), text), others.length > 0 && h('label', { class: 'wide' }, l.data.amount_cents > 0 ? $t('Komt van een eigen rekening') : $t('Gaat naar een eigen rekening'), other)),
				!open && others.some((x) => x.own) && l.data.status === 'booked' && h('p', { class: 'ttc-muted ttc-small' }, $t('Was dit een overboeking? Wis dan ook de boeking op de andere rekening.')),
				open && kid('fin_entry').some((e) => e.data.account === 'bank' && e.data.entry_date === l.data.booked_on && signed(e) === l.data.amount_cents) && h('p', { class: 'ttc-note' }, $t('Er staat al een boeking met dezelfde datum en hetzelfde bedrag. Is dit dezelfde? Kies dan “Niet boeken”.')),
				l.data.status === 'matched' && h('p', { class: 'ttc-note' }, $t('Dit hoort bij een lidgeld of bestelling. Maak je het ongedaan, dan staat die weer als niet betaald.')),
			], bank.write ? open ? [[$t('Boeken'), mirrored, 'primary'], [$t('Niet boeken'), set({ status: 'ignored', category: '', description: '' })]] : [[$t('Ongedaan maken'), set({ status: 'open', category: '', description: '' })]] : [])
		}
		// Reading a statement: CODA gives a proposal for every line, to look at before anything is booked.
		const signedEntries = () => entries.map((e) => ({ id: e.id, account: e.data.account, date: e.data.entry_date, amount: signed(e), text: e.data.description, category: e.data.category }))
		const readCoda = async (files) => {
			const got = await window.TtcCoda.read(files), all = signedEntries(), byId = new Map(all.map((e) => [e.id, e]))
			const player = start.parts.some((x) => x.part === 'player' && x.level === 'write') ? await api('GET', 'part/player').catch(() => null) : null
			const members = new Map((player?.records || []).map((r) => [r.id, `${r.data.first_name} ${r.data.last_name}`]))
			const fees = (player?.children.member_fee?.records || []).filter((f) => f.data.state === 'open' && members.has(f.data.player)).map((f) => ({ id: f.id, who: members.get(f.data.player), left: f.data.amount_cents - (f.data.paid_cents || 0), digits: (f.data.reference || '').replace(/\D/g, ''), words: window.TtcCoda.words(members.get(f.data.player)) }))
			const eventPart = start.parts.some((x) => x.part === 'volunteer_event' && x.level === 'write') ? await api('GET', 'part/volunteer_event').catch(() => null) : null
			const catOf = new Map((eventPart?.children.order_open?.records || []).map((o) => [o.data.event, o.data.category]))
			for (const o of (eventPart?.children.order_in?.records || []).filter((x) => x.data.status === 'open')) fees.push({ id: 'order:' + o.id, who: o.data.name, left: o.data.total_cents, digits: o.data.reference.replace(/\D/g, ''), words: window.TtcCoda.words(o.data.name), category: catOf.get(o.data.event) || '', text: $t`Bestelling ${o.data.name}` })
			for (const [part, kind, rows, text] of [['shop_item', 'shop', 'shop_order', $t('Shop')], ['camp', 'camp', 'camp_in', $t('Stage')]]) {
				const got1 = start.parts.some((x) => x.part === part && x.level === 'write') ? await api('GET', 'part/' + part).catch(() => null) : null
				for (const o of (got1?.children[rows]?.records || []).filter((x) => !x.data.paid_on && x.data.total_cents > 0 && !['cancelled', 'wait', 'out'].includes(x.data.status))) {
					const of = got1.records.find((x) => x.id === (kind === 'camp' ? o.data.camp : JSON.parse(o.data.lines)[0]?.item))
					fees.push({ id: `${kind}:${o.id}`, who: o.data.name, left: o.data.total_cents, digits: o.data.reference.replace(/\D/g, ''), words: window.TtcCoda.words(o.data.name), category: of?.data.category || '', text: `${kind === 'camp' ? of?.data.name || text : text} ${o.data.name}` })
				}
			}
			const done = kid('fin_bank')
			const samples = [...done.map((r) => ({ ...byId.get(r.data.entry), name: r.data.counterparty, message: r.data.message || '', amount: r.data.amount_cents, date: r.data.booked_on })),
				...kid('bank_line').map((l) => ({ name: l.data.counterparty, message: l.data.message || '', amount: l.data.amount_cents, date: l.data.booked_on, category: l.data.category, text: l.data.description || '' })),
				...all.map((e) => ({ message: '', amount: e.amount, date: e.date, category: e.category, text: e.text }))]
			reading = got.map((g) => ({ ...g, fees, samples, ibans: got.map((x) => x.iban), account: accounts.find((x) => (x.rec?.data.iban || '').replace(/\s/g, '').toUpperCase() === g.iban)?.id || '' }))
			reading.forEach(suggest)
			redraw()
		}
		const suggest = (g) => {
			g.rows = null
			const a = accounts.find((x) => x.id === g.account)
			if (!a) return
			const own = new Map([...accounts.filter((x) => x.rec?.data.iban).map((x) => [x.rec.data.iban.replace(/\s/g, '').toUpperCase(), x.id]), ...reading.filter((x) => x.account).map((x) => [x.iban, x.account])])
			const early = a.id === 'bank' ? null : a.start_on
			g.rows = window.TtcCoda.propose({ id: a.id, lines: early ? g.lines.filter((l) => l.date >= early) : g.lines, from: g.from, until: g.until, entries: signedEntries(), own, names: new Map(accounts.map((x) => [x.id, x.name])), samples: g.samples, fees: a.id === 'bank' ? g.fees : [],
				done: new Map(kid('fin_bank').filter((r) => r.data.account === a.id).map((r) => [r.data.ref, { state: r.data.status, entry: r.data.entry }])),
				open: a.id === 'bank' ? kid('bank_line').filter((l) => l.data.status === 'open').map((l) => ({ id: l.id, amount: l.data.amount_cents, date: l.data.booked_on })) : [],
				cats: cats.map((c) => ({ id: c.id, name: c.data.name, kind: c.data.kind })) })
			g.early = g.lines.length - g.rows.length
			for (const r of g.rows) r.pick = r.state === 'skipped' ? 'skip' : r.other ? 'a:' + r.other : r.fee ? 'f:' + r.fee : r.category ? 'c:' + r.category : ''
		}
		const statement = () => {
			const file = h('input', { type: 'file', multiple: true, accept: '.cod,.coda,.zip,.csv,text/csv,text/plain' })
			const open = h('section', { class: 'ttc-card' }, h('h3', {}, $t('Kies je bestanden')),
				h('p', {}, $t('Neem de CODA-bestanden van je bank, of de zip waar ze in zitten. Je mag er meer tegelijk kiezen, ook van verschillende rekeningen. Je ziet daarna voor elke verrichting een voorstel. Er wordt niets geboekt voor je bevestigt.')),
				h('p', { class: 'ttc-muted ttc-small' }, $t('Een CSV-bestand kan ook, maar alleen voor de gewone bankrekening. Die regels komen dan bij “Bank: nog te boeken”.')),
				h('div', { class: 'ttc-row' }, file, btn($t('Nakijken'), async () => {
					const files = [...file.files]
					if (!files.length) throw new Error($t('Kies eerst een bestand.'))
					const csv = files.filter((f) => /\.csv$/i.test(f.name))
					if (csv.length && files.length > 1) throw new Error($t('Lees een CSV-bestand apart in.'))
					if (!csv.length) {
						if (!kid('fin_bank') || !child(p, 'fin_bank')) throw new Error($t('De nieuwe versie is nog niet klaar. Probeer het over vijf minuten opnieuw.'))
						return readCoda(files)
					}
					const a = await api('POST', 'bank', { csv: await readFile(csv[0]) })
					say($t`${a.new} nieuwe regels ingelezen, ${a.matched} automatisch geboekt.`)
					go(p.part)
				}, 'primary')))
			const title = h('div', { class: 'ttc-row ttc-between ttc-head' }, h('h2', {}, $t('Afschrift inlezen')), reading && btn($t('Andere bestanden'), async () => { reading = null; redraw() }))
			if (!bank?.write) return [back, h('p', { class: 'ttc-note' }, $t('Je mag hier geen afschrift inlezen.'))]
			return [back, title, ...(reading ? reading.flatMap(statementOf) : [open])]
		}
		const statementOf = (g) => {
			const day1 = (d) => show({ type: 'date' }, d), a = accounts.find((x) => x.id === g.account)
			const which = choose(accounts.map((x) => [x.id, x.name]), g.account)
			which.addEventListener('change', () => { g.account = which.value; reading.forEach(suggest); redraw() })
			const known = a && (a.rec?.data.iban || '').replace(/\s/g, '').toUpperCase() === g.iban
			const head = [h('h3', {}, a ? a.name : $t`Rekening ${g.iban}`), h('p', { class: 'ttc-muted ttc-small' }, $t`${g.iban} · ${day1(g.from)} tot ${day1(g.until)} · ${g.lines.length} verrichtingen`),
				!known && h('label', {}, $t('Bij welke rekening hoort dit afschrift? Club onthoudt dat voor de volgende keer.'), which)]
			if (!g.rows) return [h('section', { class: 'ttc-card' }, head, h('p', { class: 'ttc-muted ttc-small' }, $t('Staat de rekening er niet bij? Voeg ze eerst toe bij Rekeningen.')))]
			const todo = g.rows.filter((r) => r.state === 'new'), skipped = g.rows.filter((r) => r.state === 'skipped'), there = g.rows.filter((r) => r.state === 'found' || r.state === 'done')
			const takes = (r) => (r.state === 'new' || r.state === 'skipped') && r.pick && r.pick !== 'skip'
			const other = (r) => r.pick.startsWith('a:') ? r.pick.slice(2) : null
			// What will be on it here: with the bookings below, and with the halves that come from the other statements on this page.
			const facts = h('dl', { class: 'ttc-facts' }), hint = h('p', { class: 'ttc-small' }), save = btn('', async () => {
				const list = [...g.rows.filter(takes).map((r) => ({ ...r, do: 'book' })), ...g.rows.filter((r) => r.state === 'new' && r.pick === 'skip').map((r) => ({ ...r, do: 'skip' })), ...g.rows.filter((r) => r.state === 'found').map((r) => ({ ...r, do: 'known' }))]
				const empty = list.find((r) => r.do === 'book' && !r.text.trim())
				if (empty) throw new Error($t`Vul een omschrijving in bij de verrichting van ${day1(empty.date)}.`)
				const left = todo.filter((r) => !r.pick).length
				const n = await api('POST', 'statement', { account: g.account, iban: g.iban, until: g.until, balance: g.end, rows: list.map((r) => ({ ref: r.ref, date: r.date, amount: r.amount, name: r.name, message: r.message, do: r.do,
					...(r.do === 'known' ? { entry: r.entry } : r.do === 'book' ? { text: r.text.trim(), category: r.pick.startsWith('c:') ? r.pick.slice(2) : other(r) ? between(r.amount > 0 ? 'income' : 'expense') : r.pick === 'none' ? '' : r.category, line: r.line, fee: r.pick.startsWith('f:') ? r.pick.slice(2) : null,
						...(other(r) ? { other: other(r), other_category: between(r.amount > 0 ? 'expense' : 'income'), other_text: r.text.trim() === halfText(r, other(r)) ? `Overboeking ${r.amount > 0 ? 'naar' : 'van'} ${a.name}` : r.text.trim() } : {}) } : {}) })) })
				say($t`${a.name}: ${n.booked} geboekt${n.skipped ? $t`, ${n.skipped} niet geboekt` : ''}${left ? $t`, ${left} nog open: lees het afschrift later opnieuw in` : ''}.`)
				reading = reading.filter((x) => x !== g)
				const next = await api('GET', 'part/' + p.part)
				if (!reading.length) { reading = null; go(p.part); return }
				// The rest once more: a transfer that was just booked is no longer new on the other account.
				const mine = reading.map((x) => new Map((x.rows || []).map((r) => [r.ref, r])))
				Object.assign(p, next)
				again = mine
				redraw()
			}, 'primary')
			const count = () => {
				const n = g.rows.filter(takes), open = todo.filter((r) => !r.pick).length, skip = todo.filter((r) => r.pick === 'skip').length
				const here = a.at(nextDay(g.until)) + total(n, (r) => r.amount) + total(reading.filter((x) => x !== g && x.rows).flatMap((x) => x.rows.filter((r) => takes(r) && other(r) === g.account && !g.rows.some((q) => takes(q) && other(q) === x.account && q.amount === -r.amount))), (r) => -r.amount)
				const off = g.end - here
				facts.replaceChildren(...[[$t`Bij de bank op ${day1(g.until)}`, g.end], [$t('In Club na het boeken'), here], ...(off ? [[$t('Verschil'), off]] : [])].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', { class: k === $t('Verschil') ? 'ttc-late' : null }, euro(v)))))
				hint.className = 'ttc-small' + (off ? '' : ' ttc-muted')
				hint.textContent = !off ? $t('Club is dan gelijk met de bank.') : open + skip ? $t`Er ${open + skip === 1 ? $t('is') : $t('zijn')} nog ${open + skip} ${open + skip === 1 ? $t('verrichting') : $t('verrichtingen')} zonder boeking.` : $t('Alle verrichtingen hebben een boeking. Het verschil zit dus in een oudere boeking, of in een boeking die niet op het afschrift staat.')
				const seen = g.rows.some((r) => r.state === 'found')
				save.textContent = n.length ? $t`${n.length} ${n.length === 1 ? $t('verrichting') : $t('verrichtingen')} boeken` : skip || seen || !open ? $t('Afschrift afsluiten') : $t('Nog niets te boeken')
				save.disabled = !n.length && !skip && !seen && open > 0
			}
			const halfText = (r, id) => `Overboeking ${r.amount > 0 ? 'van' : 'naar'} ${accounts.find((x) => x.id === id)?.name}`
			const line = (r) => {
				const income = r.amount > 0, kind = income ? 'income' : 'expense'
				const group = (label, list) => list.length > 0 && h('optgroup', { label }, list.map(([v, t]) => h('option', { value: v }, t)))
				const pick = h('select', { 'aria-label': $t('Boeken als') }, h('option', { value: '' }, $t('Nog kiezen…')),
					group($t('Categorie'), [...catsOf(kind).map(([id, t]) => ['c:' + id, t]), ['none', $t('Zonder categorie')]]),
					group(income ? $t('Komt van een eigen rekening') : $t('Gaat naar een eigen rekening'), accounts.filter((x) => x !== a).map((x) => ['a:' + x.id, x.name])),
					group($t('Lidgeld of bestelling van'), income && a.id === 'bank' ? g.fees.filter((f) => f.left === r.amount).map((f) => ['f:' + f.id, f.text || $t`Lidgeld ${f.who}`]) : []),
					group($t('Of'), [['skip', $t('Niet boeken')]]))
				pick.value = r.pick
				const text = h('input', { type: 'text', maxlength: 300, value: r.text, 'aria-label': $t('Omschrijving in het dagboek') })
				text.addEventListener('input', () => { r.text = text.value; r.typed = true })
				const el = h('li', {}, h('div', { class: 'who' }, h('strong', {}, r.name || r.text || $t('Verrichting')), h('span', { class: 'ttc-muted ttc-small' }, [day1(r.date), window.TtcCoda.said(r)].filter(Boolean).join(' · '))), h('span', { class: 'sum' + (income ? ' ttc-in' : '') }, (income ? '+ ' : '− ') + euro(Math.abs(r.amount))),
					pick, text, h('span', { class: 'why ttc-muted ttc-small' }, r.half && r.pick.startsWith('c:') ? r.why : r.why && r.pick ? $t`Voorstel: ${r.why}` : r.why))
				const shown = () => { el.classList.toggle('open', !r.pick); el.classList.toggle('off', r.pick === 'skip'); text.disabled = r.pick === 'skip' || r.pick.startsWith('f:') }
				r.set = (v, own) => {
					r.pick = pick.value = v
					const f = v.startsWith('f:') && g.fees.find((x) => 'f:' + x.id === v)
					if (f) { r.text = f.text || $t`Lidgeld ${f.who}`; if (f.text) r.category = f.category }
					else if (v.startsWith('a:') && !r.typed) r.text = halfText(r, v.slice(2))
					else if (!r.typed && /^(Overboeking (van|naar)|Lidgeld) /.test(r.text)) r.text = window.TtcCoda.name(r)
					text.value = r.text
					if (own) { r.own = true; r.why = '' ; el.querySelector('.why').textContent = '' }
					shown()
				}
				pick.addEventListener('change', () => {
					r.set(pick.value, true)
					// The same name without a choice yet gets the same: one answer is enough.
					if (/^[c]:/.test(r.pick) && r.name) for (const x of todo) if (x !== r && !x.own && !x.pick && x.name === r.name && (x.amount > 0) === income) x.set(r.pick)
					count()
				})
				shown()
				return el
			}
			const lines = (list) => h('ul', { class: 'ttc-lines2' }, list.map(line))
			const check = todo.filter((r) => !r.sure), clear = todo.filter((r) => r.sure)
			const was = (r) => entries.find((e) => e.id === r.entry)
			const doubt = there.filter((r) => r.far)
			count()
			return [h('section', { class: 'ttc-card' }, head, facts, hint,
				g.gaps.map((x) => h('p', { class: 'ttc-note' }, $t`Tussen ${day1(x.after)} en ${day1(x.before)} ontbreekt een afschrift: het saldo springt van ${euro(x.was)} naar ${euro(x.is)}. Lees dat afschrift ook in.`)),
				g.early > 0 && h('p', { class: 'ttc-muted ttc-small' }, $t`${g.early} verrichtingen van voor ${day1(a.start_on)} tellen niet mee: die zitten in het beginsaldo.`),
				h('div', { class: 'ttc-row' }, save)),
			check.length > 0 && h('section', { class: 'ttc-card' }, h('h3', {}, $t`Kijk deze na (${check.length})`), h('p', { class: 'ttc-muted ttc-small' }, $t('Hier is het voorstel niet zeker, of is er geen. Zonder keuze blijft een verrichting open.')), lines(check)),
			clear.length > 0 && h('section', { class: 'ttc-card' }, h('h3', {}, $t`Duidelijk voorstel (${clear.length})`), lines(clear)),
			there.length + skipped.length + g.rows.extra.length > 0 && h('section', { class: 'ttc-card' }, h('h3', {}, $t('Niets meer aan te doen')),
				g.rows.extra.length > 0 && h('details', { open: g.rows.extra.length < 6 }, h('summary', {}, $t`In het dagboek, maar niet op dit afschrift (${g.rows.extra.length})`), h('p', { class: 'ttc-muted ttc-small' }, $t('Dubbel geboekt, of met een ander bedrag of een andere datum? Dan zit hier het verschil.')), h('ul', { class: 'ttc-lines2 done' }, g.rows.extra.map((e) => h('li', {}, h('div', { class: 'who' }, h('strong', {}, e.text), h('span', { class: 'ttc-muted ttc-small' }, day1(e.date))), h('span', { class: 'sum' }, euro(e.amount)))))),
				there.length > 0 && h('details', { style: 'margin-top:12px' }, h('summary', {}, $t`Staan al in het dagboek (${there.length})`), doubt.length > 0 && h('p', { class: 'ttc-muted ttc-small' }, $t`Bij ${doubt.length} daarvan staat in het dagboek een andere dag. Is dat iets anders? Kies dan “Toch boeken”.`),
					h('ul', { class: 'ttc-lines2 done' }, [...doubt, ...there.filter((r) => !r.far)].map((r) => h('li', {}, h('div', { class: 'who' }, h('strong', {}, was(r)?.data.description || r.name || $t('Verrichting')), h('span', { class: 'ttc-muted ttc-small' }, [day1(r.date), r.far && was(r) && $t`in het dagboek op ${day1(was(r).data.entry_date)}`, r.name].filter(Boolean).join(' · '))), h('span', { class: 'sum' }, euro(r.amount)),
						r.far > 0 && btn($t('Toch boeken'), async () => { Object.assign(r, { state: 'new', entry: null, sure: false, far: 0 }); redraw() }))))),
				skipped.length > 0 && h('details', { style: 'margin-top:12px' }, h('summary', {}, $t`Eerder niet geboekt (${skipped.length})`), lines(skipped)))].filter(Boolean)
		}
		const takeOver = () => {
			const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain' })
			ask($t('Dagboek inlezen'), [h('p', {}, $t('Neem boekingen over uit een vorige boekhouding. Gebruik een CSV-bestand met de kolommen van “Dagboek voor Excel”: Datum, Omschrijving, Categorie, Rekening, Inkomst en Uitgave. Een categorie die nog niet bestaat, komt erbij. Boekingen die er al staan, komen er geen tweede keer bij.')), file],
				[[$t('Inlezen'), async () => {
					if (!file.files[0]) throw new Error($t('Kies eerst een bestand.'))
					const a = await api('POST', 'journal', { rows: journalRows(await readFile(file.files[0]), Object.fromEntries(accounts.filter((x) => !x.own).map((x) => [x.name.toLowerCase(), x.id]))) })
					say($t`${a.new} boekingen ingelezen${a.known ? $t`, ${a.known} stonden er al` : ''}.`)
					await refresh()
				}, 'primary']])
		}
		if (sub() === 'afschrift') {
			if (again && reading) {
				const kept = again
				again = null
				reading.forEach((g, i) => { suggest(g); for (const r of g.rows || []) { const o = kept[i].get(r.ref); if (o?.own && r.state === 'new') Object.assign(r, { pick: o.pick, own: true, typed: o.typed, text: o.text, why: '' }); else if (o?.typed && r.state === 'new') Object.assign(r, { text: o.text, typed: true }) } })
			}
			return statement()
		}
		const settleClaim = (c) => {
			const cat = choose(catsOf('expense'), c.data.category)
			const set = (values) => async () => { await api('POST', 'part/expense_claim/record', { id: c.id, values }); await refresh() }
			const done = c.data.status === 'paid'
			ask(`${c.data.description}: ${euro(c.data.amount_cents)}`, [
				h('dl', { class: 'ttc-facts' }, ['name', 'claim_date', 'status', 'iban', 'document_url'].map((n) => fieldOf(claim, n)).filter((f) => f && c.data[f.name]).map((f) => h('div', {}, h('dt', {}, f.label), h('dd', { class: 'ttc-text' }, link(f, c.data[f.name]))))),
				!done && claim.write && h('label', {}, $t('Categorie'), cat),
				!done && claim.write && h('p', { class: 'ttc-muted ttc-small' }, $t('Betalen doe je zelf bij je bank. Met “Betaald” komt de uitgave in het dagboek.') + (start.alone ? '' : $t(' Wie de nota indiende, krijgt een melding in de app.'))),
			], done || !claim.write ? [] : [[$t('Betaald'), async () => { await set({ status: 'paid', category: cat.value })() }, 'primary'],
				c.data.status !== 'approved' && [$t('Goedkeuren'), set({ status: 'approved' })], c.data.status !== 'rejected' && [$t('Weigeren'), set({ status: 'rejected' })]])
		}
		const countTill = () => {
			const last = [...kid('till_count')].sort((a, b) => b.data.count_date.localeCompare(a.data.count_date) || b.changed_at - a.changed_at)[0]
			const money = (v) => h('input', { inputmode: 'decimal', placeholder: '0,00', value: v === undefined || v === null ? '' : (v / 100).toFixed(2).replace('.', ',') })
			const date = h('input', { type: 'date', value: today() }), opening = money(last?.data.left_cents), left = money(), note = h('input', { type: 'text', maxlength: 200 })
			const cat = choose(catsOf('income'), cats.find((c) => c.data.kind === 'income' && /bar|toog|kantine|drank|cafet/i.test(c.data.name))?.id), event = choose(eventRefs)
			const sum = h('strong')
			const coins = COINS.map((d) => [d, h('input', { type: 'number', min: 0, max: 99999, inputmode: 'numeric', oninput: () => add() })])
			const text = () => coins.filter(([, i]) => Number(i.value) > 0).map(([d, i]) => `${d}x${Math.floor(Number(i.value))}`).join(' ')
			const add = () => { let o = 0; try { o = Number(cents(opening.value, '') || 0) } catch { /* not finished typing */ } sum.textContent = $t`Geteld: ${euro(counted(text()))} · opbrengst: ${euro(counted(text()) - o)}` }
			opening.addEventListener('input', add)
			add()
			ask($t('Kassa tellen'), [
				h('div', { class: 'ttc-grid' }, h('label', {}, $t('Datum'), date), h('label', {}, $t('Vooraf in kas'), opening)),
				h('div', { class: 'ttc-coins' }, coins.map(([d, i]) => h('label', {}, euro(d), i))), sum,
				h('div', { class: 'ttc-grid' }, h('label', {}, $t('Blijft in kas (leeg: evenveel als vooraf)'), left), h('label', {}, $t('Categorie'), cat), events.length > 0 && h('label', {}, $t('Evenement'), event), h('label', {}, $t('Opmerking'), note)),
			], [[$t('Bewaren'), async () => {
				if (!text()) throw new Error($t('Vul in hoeveel munten en briefjes je telt.'))
				const l = cents(left.value, $t('Blijft in kas'))
				if (Number(l) > counted(text())) throw new Error($t('Er kan niet meer in kas blijven dan je geteld hebt.'))
				await api('POST', 'part/till_count/record', { id: null, values: { count_date: date.value, counts: text(), opening_cents: cents(opening.value, $t('Vooraf in kas')) || '0', left_cents: l, note: note.value, category: cat.value, event: event.value } })
				await refresh()
			}, 'primary']])
		}
		const showCount = (t) => ask($t`Kassatelling ${val(till, t, 'count_date')}`, [
			h('table', {}, h('tbody', {}, (t.data.counts || '').split(' ').filter(Boolean).map((x) => { const [d, n] = x.split('x').map(Number); return h('tr', {}, h('td', {}, `${n} × ${euro(d)}`), h('td', { class: 'num' }, euro(d * n))) }),
				h('tr', { class: 'ttc-total' }, h('td', {}, $t('Geteld')), h('td', { class: 'num' }, euro(counted(t.data.counts)))), h('tr', {}, h('td', {}, $t('Vooraf in kas')), h('td', { class: 'num' }, euro(t.data.opening_cents))))),
			t.data.note && h('p', {}, t.data.note)],
		till.write ? [[$t('Wissen'), async () => { await api('POST', `part/till_count/record/${t.id}/delete`); await refresh() }, 'error']] : [])

		const list = h('div')
		const fill = () => {
			const q = search.toLowerCase()
			const text = (e) => [e.data.description, known.get(e.data.category), eventOf(e), euro(e.data.amount_cents), show({ type: 'date' }, e.data.entry_date)].join(' ').toLowerCase()
			const found = inYear.filter((e) => !q || text(e).includes(q)).sort((a, b) => b.data.entry_date.localeCompare(a.data.entry_date) || b.changed_at - a.changed_at)
			const few = q || allEntries || found.length <= 25 ? found : found.slice(0, 20)
			list.replaceChildren(table(entry, few, columns, editEntry, q ? $t('Niets gevonden.') : $t('Nog geen boekingen in dit boekjaar.')),
				...(few.length < found.length ? [h('div', { class: 'ttc-row', style: 'margin-top:12px' }, btn($t`Alle ${found.length} boekingen tonen`, async () => { allEntries = true; fill() }))] : []))
		}
		fill()
		const fact = (label, v) => h('div', {}, h('dt', {}, label), h('dd', {}, euro(v)))
		// Every month of the book year: what came in and what went out.
		const months = Array.from({ length: 12 }, (_, n) => {
			const d = new Date(Date.UTC(year, month - 1 + n, 1)), key = d.toISOString().slice(0, 7), of = inYear.filter((e) => e.data.entry_date.startsWith(key))
			return { short: new Intl.DateTimeFormat($loc, { month: 'short', timeZone: 'UTC' }).format(d).replace('.', ''), long: MONTHS[d.getUTCMonth()], income: total(of.filter((e) => e.data.kind === 'income'), (e) => e.data.amount_cents), expense: total(of.filter((e) => e.data.kind === 'expense'), (e) => e.data.amount_cents) }
		})
		const top = Math.max(1, ...months.flatMap((m) => [m.income, m.expense]))
		const chart = h('div', { class: 'ttc-chart' },
			h('p', { class: 'ttc-key' }, h('span', { class: 'in' }, $t('Inkomsten '), h('b', {}, euro(all('income')))), h('span', { class: 'out' }, $t('Uitgaven '), h('b', {}, euro(all('expense'))))),
			h('ol', {}, months.map((m) => h('li', { title: $t`${m.long}: ${euro(m.income)} in, ${euro(m.expense)} uit`, 'aria-label': $t`${m.long}: ${euro(m.income)} inkomsten, ${euro(m.expense)} uitgaven` },
				h('span', { class: 'bars', 'aria-hidden': 'true' }, h('i', { class: 'in', style: `height:${(100 * m.income / top).toFixed(1)}%` }), h('i', { class: 'out', style: `height:${(100 * m.expense / top).toFixed(1)}%` })), h('span', { 'aria-hidden': 'true' }, m.short)))))
		const card = (title, button, ...rest) => h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, title), button), ...rest)
		const fold = (title, body) => h('details', { style: 'margin-top:12px' }, h('summary', {}, title), body)
		const lineColumns = [[$t('Tegenpartij'), (l) => [l.data.counterparty || $t('Onbekend'), h('span', { class: 'ttc-phone ttc-muted ttc-small' }, val(bank, l, 'booked_on'))]], [$t('Datum'), (l) => val(bank, l, 'booked_on'), 'opt'], [$t('Mededeling'), (l) => l.data.message || '–', 'opt'], [$t('Bedrag'), (l) => euro(l.data.amount_cents), 'num']]
		const claimColumns = [[$t('Omschrijving'), (c) => c.data.description], [$t('Van'), (c) => c.data.name], [$t('Datum'), (c) => val(claim, c, 'claim_date'), 'opt'], [$t('Status'), (c) => val(claim, c, 'status')], [$t('Bedrag'), (c) => euro(c.data.amount_cents), 'num']]
		const newest = (field) => (a, b) => String(b.data[field]).localeCompare(String(a.data[field]))
		const toBook = kid('bank_line').filter((l) => l.data.status === 'open').sort(newest('booked_on'))
		const booked = kid('bank_line').filter((l) => l.data.status !== 'open' && l.data.booked_on >= from && l.data.booked_on < until).sort(newest('booked_on'))
		const toPay = kid('expense_claim').filter((c) => ['submitted', 'approved'].includes(c.data.status)).sort(newest('claim_date'))
		const settled = kid('expense_claim').filter((c) => !toPay.includes(c) && c.data.claim_date >= from && c.data.claim_date < until).sort(newest('claim_date'))
		const counts = kid('till_count').filter((t) => t.data.count_date >= from && t.data.count_date < until).sort(newest('count_date'))
		const plans = events1.linesOf(p), settle = events.filter((e) => inYear.some((x) => x.data.event === e.id) || (plans.some((l) => l.data.event === e.id) && e.data.starts_on >= from && e.data.starts_on < until)).map((e) => { const l = plans.filter((x) => x.data.event === e.id); return { id: e.id, name: e.data.title, plan: l.length ? total(l, (x) => (x.data.kind === 'income' ? 1 : -1) * events1.worth(x)) : null, result: total(entries.filter((x) => x.data.event === e.id), signed) } })
		return [
			h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, p.label), h('p', { class: 'ttc-muted ttc-small' }, start.alone ? '' : $t`gelijk met de app: ${when(p.last_sync)}`)),
				h('div', { class: 'ttc-row' }, h('div', { class: 'ttc-year', role: 'group', 'aria-label': $t('Boekjaar') }, turn(year - 1, '‹', $t('Vorig boekjaar')), h('strong', {}, name(year)), turn(year + 1, '›', $t('Volgend boekjaar'))),
					menu($t('Meer'), btn($t('Jaarverslag'), async () => go(p.part + '/jaarverslag')),
						btn($t('Dagboek voor Excel'), async () => download(`dagboek-${name(year)}.csv`, [['Datum', 'Omschrijving', 'Categorie', 'Evenement', 'Rekening', 'Inkomst', 'Uitgave', 'Bewijsstuk'],
							...[...inYear].sort(by((e) => e.data.entry_date)).map((e) => [e.data.entry_date, e.data.description, known.get(e.data.category), eventOf(e), accountName(e), e.data.kind === 'income' ? e.data.amount_cents : '', e.data.kind === 'expense' ? e.data.amount_cents : '', e.data.document_url]),
							['', $t('Totaal'), '', '', '', all('income'), all('expense'), '']])),
						p.write && btn($t('Categorie toevoegen'), async () => editor(p, null, refresh, { title: $t('Nieuwe categorie') })),
						start0?.records[0] && start0.write && btn($t('Boekjaar en beginsaldo'), async () => editor(start0, start0.records[0], refresh, { title: $t('Boekjaar en beginsaldo') })),
						p.write && btn($t('Dagboek inlezen'), async () => takeOver())),
					p.write && btn($t('Boeking toevoegen'), async () => newEntry(), 'primary'))),
			...above,
			h('section', { class: 'ttc-band' }, h('dl', {}, ...(more1 ? [fact($t('Nu op alle rekeningen'), total(accounts, (x) => x.at()))] : [fact($t('Nu op de bank'), accounts[0].at()), fact($t('Nu in kas'), accounts.find((x) => x.id === 'cash')?.at() || 0)]), fact($t`Resultaat ${name(year)}`, all('income') - all('expense'))), chart),
			holder && (holder.write || more1) && card($t('Rekeningen'), holder.write && h('div', { class: 'ttc-row' }, accounts.length > 1 && btn($t('Overboeking'), async () => transfer()), btn($t('Rekening toevoegen'), async () => account())),
				table(holder, accounts, [[$t('Rekening'), (x) => [x.name, x.bank && h('span', { class: 'ttc-under ttc-muted ttc-small' }, x.bank), checked(x)]], [$t('Saldo nu'), (x) => euro(x.at()), 'num']], (x) => account(x), '')),
			bank && (bank.write || toBook.length + booked.length > 0) && card(toBook.length ? $t`Bank: nog te boeken (${toBook.length})` : $t('Bank'), bank.write && btn($t('Afschrift inlezen'), async () => { reading = null; go(p.part + '/afschrift') }),
				toBook.length ? table(bank, toBook, lineColumns, settleLine, '') : h('p', { class: 'ttc-muted' }, $t('Er is niets meer te boeken.')),
				booked.length > 0 && fold($t`Afgehandeld (${booked.length})`, table(bank, booked, [...lineColumns.slice(0, 2), [$t('Status'), (l) => val(bank, l, 'status')], lineColumns[3]], settleLine, ''))),
			claim && (start.alone && claim.write || kid('expense_claim').length > 0) && card(toPay.length ? $t`Onkostennota’s: nog te betalen (${toPay.length})` : $t('Onkostennota’s'), start.alone && claim.write && btn($t('Nota toevoegen'), async () => editor(claim, null, refresh, { title: $t('Nieuwe onkostennota'), hide: ['status'], start: { claim_date: today() } })),
				toPay.length ? table(claim, toPay, claimColumns, settleClaim, '') : h('p', { class: 'ttc-muted' }, $t('Er zijn geen open nota’s.')),
				settled.length > 0 && fold($t`Afgehandeld (${settled.length})`, table(claim, settled, claimColumns, settleClaim, ''))),
			child(p, 'expense_note') && (p.write || kid('expense_note').length > 0) && (() => {
				const P = child(p, 'expense_note'), all = kid('expense_note').slice().sort(newest('day')), todo = all.filter((c) => ['submitted', 'approved'].includes(c.data.status)), done = all.filter((c) => !todo.includes(c)), box = h('div', { style: 'margin-top:12px' })
				const open = (c) => more.claim(P, c, { accounts: accounts.map((x) => [x.id, x.name]), cats: catsOf('expense'), events: eventRefs, refresh })
				if (p.write) more.claimSwitch(box); else box.remove()
				return card(todo.length ? $t`Onkostennota’s van leden: nog te behandelen (${todo.length})` : $t('Onkostennota’s van leden'), null, todo.length ? table(P, todo, more.claimColumns(P), open, '') : h('p', { class: 'ttc-muted' }, $t('Er zijn geen open nota’s van leden.')), done.length > 0 && fold($t`Afgehandeld (${done.length})`, table(P, done, more.claimColumns(P), open, '')), p.write && box)
			})(),
			h('div', { class: 'ttc-two' }, side('income', $t('Inkomsten')), side('expense', $t('Uitgaven'))),
			card($t('Dagboek'), h('div', { class: 'ttc-row' },
				h('input', { type: 'search', class: 'ttc-search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken in het dagboek'), value: search, oninput: (e) => { search = e.target.value; fill() } })), list),
			till && (till.write || counts.length > 0) && card($t('Kassa'), till.write && fieldOf(till, 'counts') && btn($t('Kassa tellen'), async () => countTill()),
				table(till, counts, ['count_date', [$t('Geteld'), (t) => euro(t.data.counted_cents ?? counted(t.data.counts)), 'num'], [$t('Opbrengst'), (t) => euro((t.data.counted_cents ?? counted(t.data.counts)) - t.data.opening_cents), 'num'], [$t('Opmerking'), (t) => t.data.note || '–', 'opt']], showCount, $t('Nog geen tellingen in dit boekjaar.'))),
			settle.length > 0 && card($t('Resultaat per evenement'), null, table(entry, settle, [[$t('Evenement'), (e) => e.name], [$t('Begroot'), (e) => e.plan === null ? '–' : euro(e.plan), 'num'], [$t('Werkelijk'), (e) => euro(e.result), 'num']], (e) => go(`${p.part}/evenement-${e.id}`), '')),
			h('p', { class: 'ttc-muted ttc-small' }, $t`Lidgelden beheer je ${start.parts.some((x) => x.part === 'player') ? $t('bij Leden') : $t('daar ook')}: een betaald lidgeld staat hier als “Lidgeld”, zonder naam.`)]
	}
	// --- members: the list, one member with card, parents and fees, and the fees of a season ---
	const fullName = (r) => `${r.data.last_name} ${r.data.first_name}`
	const age = (r) => { const b = r.data.birth_date; if (!b) return null; const t = today(); return Number(t.slice(0, 4)) - Number(b.slice(0, 4)) - (t.slice(5) < b.slice(5) ? 1 : 0) }
	// Sorted out once per list that came in, because every row of the members asks for its own.
	const sorted = new WeakMap(), once = (list, make) => { if (!sorted.has(list)) sorted.set(list, make(list)); return sorted.get(list) }
	const of = (p, name, r) => {
		const list = p.children[name]?.records
		return list ? once(list, (l) => l.reduce((m, x) => m.set(x.data.player, [...(m.get(x.data.player) || []), x]), new Map())).get(r.id) || [] : []
	}
	const cardOf = (p, r) => of(p, 'member_card', r)[0]
	const mailsOf = (p, r) => { const c = cardOf(p, r)?.data || {}; return [...new Set([c.email, c.email2, ...of(p, 'guardian', r).map((g) => g.data.email), r.data.login_email].filter(Boolean).map((x) => x.toLowerCase()))] }
	const kindOf = (p, r) => val(p, r, r.data.membership ? 'membership' : 'member_status')
	const plansOf = (p) => once(p.children.fee_plan?.records || [], (l) => l.slice().sort((a, b) => b.data.season.localeCompare(a.data.season) || a.data.name.localeCompare(b.data.name, 'nl')))
	const feeTag = (f) => h('span', { class: 'ttc-tag ' + (f.data.state === 'open' ? 'wait' : 'ok') }, f.data.state === 'open' ? (f.data.paid_cents > 0 ? $t`${euro(f.data.paid_cents)} betaald` : $t('Te betalen')) : $t('Betaald'))
	const feesNow = (p, r) => { const now = new Set(plansOf(p).filter((x) => x.data.season === season()).map((x) => x.id)); return of(p, 'member_fee', r).filter((f) => now.has(f.data.plan)) }
	const rank = (r, big = false) => { const t = (r.data.ranking || '–').trim(); return h('span', { class: `ttc-rank${big ? ' big' : ''} r-${/^[A-E]/i.test(t) ? t[0].toLowerCase() : 'n'}`, title: t === '–' ? $t('Geen klassement') : $t`Klassement ${t}` }, t.slice(0, 4)) }
	const MEMBER_LABELS = { last_name: ['familienaam', 'naam', 'achternaam'], first_name: ['voornaam'], birth_date: ['geboortedatum'], member_number: ['federatienummer', 'lidnummer federatie'], ranking: ['kl', 'klassement'], active: ['actief'] }
	const CARD_LABELS = { address: ['adres'], postcode: ['postcode'], city: ['gemeente', 'woonplaats'], mobile: ['mobiel', 'gsm'], phone: ['telefoon'], email: ['emailadres', 'email'], sex: ['sexe', 'geslacht'], statute: ['statuut'],
		member_since: ['lid sinds', 'aangesloten op'], left_on: ['uitgeschreven op'], other_club: ['andere club'], trainer: ['is trainer'], board: ['is bestuurslid'], volunteer: ['is vrijwilliger'], staff: ['is medewerker'],
		consent_general: ['gdpr algemeen'], consent_email: ['gdpr emails', 'gdpr e mails'], consent_sms: ['gdpr sms'], consent_birth: ['gdpr geboortedata', 'gdpr geboortedatum'], consent_photo: ['gdpr foto', 'gdpr fotos'], consent_list: ['gdpr overzicht'], remark: ['opmerking', 'opmerkingen'] }
	// These never leave the computer of who reads the file.
	const NEVER = /insz|rijksregister|identiteitskaart|bankrekening|iban|^bic$|financi/
	const memberRows = (text) => {
		const [head, ...rows] = parseCsv(text)
		const plain = (x) => x.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').replace(/e-mail/g, 'email').replace(/[^a-z]+/g, ' ').trim()
		const names = (head || []).map(plain)
		const at = (labels) => labels.map((l) => names.indexOf(l)).find((n) => n >= 0) ?? -1
		const spots = (map) => Object.entries(map).map(([k, l]) => [k, at(l)]).filter(([, n]) => n >= 0)
		const player = spots(MEMBER_LABELS), card = spots(CARD_LABELS), papa = at(['papa', 'vader']), mama = at(['mama', 'moeder'])
		if (!player.some(([k]) => k === 'last_name') || !player.some(([k]) => k === 'first_name')) throw new Error($t('De kolommen “Familienaam” en “Voornaam” ontbreken in dit bestand.'))
		const used = new Set([...player, ...card].map(([, n]) => n).concat(papa, mama))
		const date = (v) => { const d = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); const t = d ? `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : v.slice(0, 10); return /^0000|^0001/.test(t) ? '' : t }
		const yes = (v) => /^(ja|yes|j|y|x|1|true|waar|ok|✓|✔)$/i.test(v), no = (v) => /^(nee|neen|no|n|0|false|onwaar)$/i.test(v)
		const value = (k, v) => {
			if (v === '') return ''
			if (['birth_date', 'member_since', 'left_on'].includes(k)) return date(v)
			if (['trainer', 'board', 'volunteer', 'staff'].includes(k)) return yes(v)
			if (k === 'active') return !no(v)
			if (k.startsWith('consent_')) return yes(v) ? 'yes' : no(v) ? 'no' : ''
			if (k === 'sex') return /^(m|man|h)/i.test(v) ? 'm' : /^(v|f|d)/i.test(v) ? 'f' : /^x/i.test(v) ? 'x' : ''
			return v
		}
		return {
			left: (head || []).filter((x, n) => x && !used.has(n)),
			rows: rows.map((r) => {
				const out = { player: Object.fromEntries(player.map(([k, n]) => [k, value(k, r[n] || '')])), card: Object.fromEntries(card.map(([k, n]) => [k, value(k, r[n] || '')])) }
				const mails = (out.card.email || '').split(/[;,\s]+/).filter(Boolean)
				if (mails.length > 1) { out.card.email = mails[0]; out.card.email2 = mails[1] }
				const parents = [papa >= 0 && r[papa] && $t`Papa: ${r[papa]}`, mama >= 0 && r[mama] && $t`Mama: ${r[mama]}`].filter(Boolean)
				if (parents.length) out.card.parents = parents.join('\n')
				return out
			}),
		}
	}
	const readMembers = (refresh) => {
		const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain' })
		const names = (title, list) => list.length > 0 && h('details', {}, h('summary', {}, `${title} (${list.length})`), h('p', { class: 'ttc-small' }, list.join(', ')))
		ask($t('Ledenlijst inlezen'), [h('p', {}, $t('Kies de CSV-export van je vorige ledenlijst, met de kolomnamen op de eerste rij. Wie hier al staat, wordt herkend aan het federatienummer of aan naam en geboortedatum. Bij hen vullen we alleen aan wat nog leeg is.')),
			h('p', { class: 'ttc-muted ttc-small' }, $t('Rijksregisternummer, identiteitskaart en bankrekening worden nooit meegenomen, ook niet als ze in het bestand staan.')), file], [[$t('Nakijken'), async () => {
			if (!file.files[0]) throw new Error($t('Kies eerst een bestand.'))
			const { rows, left } = memberRows(await readFile(file.files[0]))
			const a = await api('POST', 'members', { rows, dry: true })
			ask($t('Klopt dit?'), [h('p', {}, h('strong', {}, $t`${a.known} leden herkend, ${a.new} nieuwe leden.`), $t(' Er is nog niets gewijzigd.')),
				names($t('Nieuw'), a.names), names($t('Staan hier als actief, maar niet in het bestand'), a.missing), names($t('Niet zeker wie dit is, wordt overgeslagen'), a.doubt), names($t('Niet overgenomen waarden'), a.skipped),
				names($t('Kolommen die niet meekomen'), left.map((x) => NEVER.test(x.toLowerCase()) ? x + $t(' (bewust niet)') : x))],
			[[$t('Inlezen'), async () => {
				const b = await api('POST', 'members', { rows, dry: false })
				say($t`${b.new} leden toegevoegd, ${b.known} aangevuld.`)
				await refresh()
			}, 'primary']])
		}, 'primary']])
	}
	// The same kind of file, with those who left.
	const readPast = (refresh) => {
		const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain' })
		const names = (title, list) => list.length > 0 && h('details', {}, h('summary', {}, `${title} (${list.length})`), h('p', { class: 'ttc-small' }, list.join(', ')))
		ask($t('Oud-leden inlezen'), [h('p', {}, $t('Kies de CSV-export van de niet-actieve leden, met de kolomnamen op de eerste rij. Ze komen alleen in deze lijst, niet bij Leden en niet in de app.')), file], [[$t('Nakijken'), async () => {
			if (!file.files[0]) throw new Error($t('Kies eerst een bestand.'))
			const { fields } = await api('GET', 'part/member_past'), keep = new Set(fields.map((f) => f.name))
			const rows = memberRows(await readFile(file.files[0])).rows.map((r) => ({ player: Object.fromEntries(Object.entries({ ...r.card, ...r.player }).filter(([k]) => keep.has(k))) }))
			const a = await api('POST', 'past', { rows, dry: true })
			ask($t('Klopt dit?'), [h('p', {}, h('strong', {}, $t`${a.new} nieuwe oud-leden, ${a.known} staan er al.`), $t(' Er is nog niets gewijzigd.')),
				h('p', { class: 'ttc-muted ttc-small' }, $t('Rijksregisternummer, identiteitskaart en bankrekening worden nooit meegenomen.')),
				names($t('Nieuw'), a.names), names($t('Staan nog bij Leden, worden overgeslagen'), a.member), names($t('Dubbel of niet zeker wie dit is, wordt overgeslagen'), a.doubt), names($t('Niet overgenomen waarden'), a.skipped)],
			a.new + a.known > 0 ? [[$t('Inlezen'), async () => { const b = await api('POST', 'past', { rows, dry: false }); say($t`${b.new} oud-leden toegevoegd, ${b.known} aangevuld.`); await refresh() }, 'primary']] : [])
		}, 'primary']])
	}
	const leaves = (r) => {
		const day = h('input', { type: 'date', value: today() })
		ask($t`${fullName(r)} naar oud-leden`, [h('p', {}, $t('De ledenkaart en de ouders verhuizen mee en staan dan alleen nog bij Oud-leden.') + (start.alone ? $t(' Met een code aanmelden kan dit lid dan niet meer.') : $t(' In de app is dit lid niet meer actief.'))), h('label', {}, $t('Uitgeschreven op'), day)],
		[[$t('Naar oud-leden'), async () => { const x = await api('POST', 'leave', { id: r.id, left_on: day.value || null }); api('POST', 'part/player/sync').catch(() => {}); go('member_past/' + x.id) }, 'primary']])
	}
	const comeBack = async (r) => {
		const p = await api('GET', 'part/player'), d = r.data
		const c = p.children.member_card
		const cardBack = async (id) => c && api('POST', 'part/member_card/record', { id: null, values: { player: id, ...Object.fromEntries(c.fields.filter((f) => f.type !== 'ref' && f.name !== 'left_on' && ![null, undefined, false].includes(d[f.name])).map((f) => [f.name, d[f.name]])) } })
		// Who left from here is still in the app, not active.
		const was = p.records.filter((x) => !x.data.active && (d.member_number ? x.data.member_number === d.member_number : fullName(x).toLowerCase() === fullName(r).toLowerCase() && x.data.birth_date === d.birth_date))
		if (was.length === 1) return ask($t('Weer lid maken'), h('p', {}, $t`${fullName(r)} wordt weer een actief lid${start.alone ? '' : $t(', ook in de app')}. De ledenkaart verhuist mee. Ouders die ${start.alone ? $t('met een code') : $t('in de app')} meekijken, voeg je opnieuw toe.`), [[$t('Weer lid maken'), async () => {
			await api('POST', 'part/player/record', { id: was[0].id, values: { active: true } })
			await cardBack(was[0].id)
			await api('POST', `part/member_past/record/${r.id}/delete`)
			go('player/' + was[0].id)
		}, 'primary']])
		editor(p, null, null, { title: $t('Weer lid maken'), hide: ['active'], set: { active: true }, start: { last_name: d.last_name, first_name: d.first_name, birth_date: d.birth_date, member_number: d.member_number }, saved: async (id) => {
			await cardBack(id)
			await api('POST', `part/member_past/record/${r.id}/delete`)
			go('player/' + id)
		} })
	}
	const newMember = (p, refresh) => editor(p, null, refresh, { title: $t('Nieuw lid'), hide: ['active'], set: { active: true }, saved: async (id) => { go(`${p.part}/${id}`) } })
	// One fee: paid, not paid after all, or another amount.
	const settleFee = (p, r, f, refresh) => {
		const c = child(p, 'member_fee'), plan = plansOf(p).find((x) => x.id === f.data.plan), open = f.data.state === 'open'
		const set = (values) => async () => { await api('POST', 'part/member_fee/record', { id: f.id, values }); await refresh() }
		const day = h('input', { type: 'date', value: today(), max: today() }), known = h('input', { type: 'checkbox' })
		const amount = h('input', { inputmode: 'decimal', value: (f.data.amount_cents / 100).toFixed(2).replace('.', ',') }), note = h('input', { type: 'text', maxlength: 300, value: f.data.note || '' })
		ask(`${fullName(r)}: ${plan ? `${plan.data.name} ${plan.data.season}` : $t('lidgeld')}`, [
			h('dl', { class: 'ttc-facts' }, [[$t('Bedrag'), euro(f.data.amount_cents)], [$t('Status'), feeTag(f)], !open && [$t('Betaald op'), val(c, f, 'paid_on')], f.data.reference && [$t('Mededeling'), f.data.reference]].filter(Boolean).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b)))),
			open && c.write && h('div', { class: 'ttc-grid' }, h('label', {}, $t('Bedrag'), amount), h('label', {}, $t('Opmerking'), note), h('label', {}, $t('Betaald op'), day),
				h('label', { class: 'inline wide' }, known, $t('De betaling staat al in het dagboek (niet nog eens boeken)'))),
			!open && f.data.state === 'paid' && c.write && h('p', { class: 'ttc-muted ttc-small' }, $t('Zet je dit terug op te betalen, dan gaat de boeking ook weg uit het dagboek.')),
		], !c.write ? [] : open ? [
			[$t('Betaald'), async () => { await set({ amount_cents: cents(amount.value, $t('Bedrag')), note: note.value, state: known.checked ? 'booked' : 'paid', paid_on: day.value || today() })() }, 'primary'],
			[$t('Bewaren'), async () => { await set({ amount_cents: cents(amount.value, $t('Bedrag')), note: note.value })() }],
			!f.data.paid_cents && [$t('Wissen'), async () => { await api('POST', `part/member_fee/record/${f.id}/delete`); await refresh() }, 'error'],
		] : [[$t('Toch niet betaald'), set({ state: 'open', paid_on: '' })], f.data.paid_on && [$t('Attest maken'), async () => { more.attestOf(f.id); return false }]])
	}
	const charge = async (p, plan, members) => { for (const r of members) await api('POST', 'part/member_fee/record', { id: null, values: { player: r.id, plan: plan.id, amount_cents: String(plan.data.amount_cents), state: 'open' } }) }
	const askCharge = (p, r, refresh) => {
		const has = new Set(of(p, 'member_fee', r).map((f) => f.data.plan))
		const pick = choose(plansOf(p).filter((x) => !has.has(x.id)).map((x) => [x.id, `${x.data.name} ${x.data.season}: ${euro(x.data.amount_cents)}`]))
		ask($t('Lidgeld aanrekenen'), [h('label', {}, $t('Soort lidgeld'), pick)], [[$t('Aanrekenen'), async () => {
			const plan = plansOf(p).find((x) => x.id === pick.value)
			if (!plan) throw new Error($t('Kies een soort lidgeld.'))
			await charge(p, plan, [r]); await refresh()
		}, 'primary']])
	}
	const memberPage = (p, r, refresh) => {
		const cards = child(p, 'member_card'), guardian = child(p, 'guardian'), fee = child(p, 'member_fee')
		const card = cardOf(p, r), years = age(r), fees = of(p, 'member_fee', r), family = of(p, 'guardian', r)
		const edit = async () => editor({ ...cards, nodelete: true }, card || null, refresh, { title: $t`Ledenkaart van ${r.data.first_name}`, ...(card ? {} : { set: { player: r.id } }) })
		const filled = cards ? cards.fields.filter((f) => f.type !== 'ref' && f.type !== 'bool' && !(guardian && f.name === 'parents') && card?.data[f.name]) : []
		const roles = cards && card ? cards.fields.filter((f) => f.type === 'bool' && card.data[f.name]) : []
		const own = [[$t('Geboortedatum'), val(p, r, 'birth_date') + (years === null ? '' : $t` (${years} jaar)`)], [$t('Klassement'), val(p, r, 'ranking')], [$t('Statuut'), kindOf(p, r)], [$t('Federatienummer'), val(p, r, 'member_number')], [start.alone ? $t('E-mailadres') : $t('Inloggen in de app met'), link(fieldOf(p, 'login_email'), r.data.login_email)]].filter((x) => x[1] !== '–')
		return [h('div', { class: 'ttc-cols' }, h('div', {},
			cards && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Ledenkaart')), cards.write && btn(card ? $t('Kaart wijzigen') : $t('Kaart invullen'), edit)),
				filled.length + roles.length ? [h('dl', { class: 'ttc-facts' }, filled.map((f) => h('div', {}, h('dt', {}, f.label), h('dd', { class: 'ttc-text' }, link(f, card.data[f.name]))))), roles.length > 0 && h('div', { class: 'ttc-choices' }, roles.map((f) => h('span', { class: 'ttc-tag' }, f.label)))]
					: h('p', { class: 'ttc-muted' }, $t('Nog niets ingevuld.')),
				h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:12px' }, start.alone ? $t('Met het e-mailadres kan dit lid een code krijgen, bij Toegang leden.') : $t('De ledenkaart staat alleen in Nextcloud, niet in de app.'))),
			guardian && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Ouders en voogden')), guardian.write && btn($t('Ouder of voogd toevoegen'), async () => editor(guardian, null, refresh, { title: $t('Nieuwe ouder of voogd'), set: { player: r.id }, start: { last_name: r.data.last_name } }))),
				table(guardian, family, [[$t('Naam'), fullName], 'relationship', [$t('E-mailadres'), (g) => g.data.email], [$t('Eerste contact'), (g) => val(guardian, g, 'is_primary'), 'opt']], (g) => editor(guardian, g, refresh, { title: fullName(g) }), $t('Nog niemand.')),
				cards && card?.data.parents && h('dl', { class: 'ttc-facts', style: 'margin-top:14px' }, h('div', {}, h('dt', {}, $t('Telefoon en andere gegevens')), h('dd', { class: 'ttc-text' }, card.data.parents))),
				h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, start.alone ? $t('Wie in deze lijst staat, kan met dit e-mailadres een code krijgen en ziet dan dit lid. De telefoonnummers wijzig je met “Kaart wijzigen”.') : $t('Wie in deze lijst staat, kan met dit e-mailadres in de app dit lid volgen. De telefoonnummers wijzig je met “Kaart wijzigen”. Die staan alleen in Nextcloud.')))), h('div', {},
			h('section', { class: 'ttc-card' }, h('h3', {}, $t('Speler')), h('dl', { class: 'ttc-lines' }, own.map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', { class: 'ttc-text' }, b))))),
			fee && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Lidgeld')), fee.write && plansOf(p).length > 0 && btn($t('Lidgeld aanrekenen'), async () => askCharge(p, r, refresh))),
				table(fee, fees.map((f) => ({ ...f, plan: plansOf(p).find((x) => x.id === f.data.plan) })).sort(by((f) => f.plan?.data.season)).reverse(), [[$t('Lidgeld'), (f) => [f.plan ? `${f.plan.data.name} ${f.plan.data.season}` : $t('Lidgeld'), f.data.paid_on && h('span', { class: 'ttc-under ttc-muted ttc-small' }, $t`betaald op ${val(fee, f, 'paid_on')}`)]], [$t('Status'), feeTag], [$t('Bedrag'), (f) => euro(f.data.amount_cents), 'num']],
					(f) => settleFee(p, r, f, refresh), $t('Nog geen lidgeld.'))))),
			r.data.active && trainers.mayAdd() && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('p', {}, $t`Geeft ${r.data.first_name} training?`), btn($t('Naar de trainersfiche'), async () => trainers.add(r.id)))),
			p.write && r.data.active && start.parts.some((x) => x.part === 'member_past' && x.level === 'write') && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('p', {}, $t`Is ${r.data.first_name} gestopt?`), btn($t('Naar oud-leden'), async () => leaves(r)))),
		]
	}
	let feeSeason = null
	const feesPage = (p, refresh, redraw) => {
		const plans = child(p, 'fee_plan'), fee = child(p, 'member_fee'), people = new Map(p.records.map((r) => [r.id, r]))
		const seasons = [...new Set(plansOf(p).map((x) => x.data.season))]
		const now = seasons.includes(feeSeason) ? feeSeason : seasons.includes(season()) ? season() : seasons[0]
		const pick = h('select', { 'aria-label': $t('Seizoen'), style: 'width:auto' }, seasons.map((s) => h('option', { value: s }, s)))
		pick.value = now ?? ''
		pick.addEventListener('change', () => { feeSeason = pick.value; redraw() })
		const mine = (plan) => fee.records.filter((f) => f.data.plan === plan.id && people.has(f.data.player))
		const sum = (list, f) => list.reduce((t, x) => t + f(x.data), 0)
		const shown = plansOf(p).filter((x) => x.data.season === now)
		const all = shown.flatMap(mine)
		const addTo = (plan) => {
			const has = new Set(mine(plan).map((f) => f.data.player))
			const free = p.records.filter((r) => r.data.active && !has.has(r.id)).sort(by(fullName))
			const boxes = free.map((r) => [r, h('input', { type: 'checkbox' })])
			const kind = choose(fieldOf(p, 'membership').options)
			kind.options[0].textContent = $t('Iedereen')
			const mark = (on) => async () => { for (const [r, b] of boxes) if (kind.value === '' || (r.data.membership || r.data.member_status) === kind.value) b.checked = on }
			ask($t`${plan.data.name} ${plan.data.season} aanrekenen`, free.length ? [h('div', { class: 'ttc-row' }, h('div', { style: 'width:200px' }, kind), btn($t('Aanvinken'), mark(true)), btn($t('Uitvinken'), mark(false))),
				h('div', { class: 'ttc-ticks' }, boxes.map(([r, b]) => h('label', { class: 'inline' }, b, fullName(r), h('span', { class: 'ttc-muted ttc-small' }, r.data.membership ? kindOf(p, r) : ''))))] : h('p', {}, $t('Alle actieve leden hebben dit lidgeld al.')),
			free.length ? [[$t('Aanrekenen'), async () => {
				const chosen = boxes.filter(([, b]) => b.checked).map(([r]) => r)
				if (!chosen.length) throw new Error($t('Vink minstens één lid aan.'))
				await charge(p, plan, chosen); say($t`${chosen.length} keer aangerekend.`); await refresh()
			}, 'primary']] : [])
		}
		const fact = (a, b) => h('div', {}, h('dt', {}, a), h('dd', {}, b))
		return [h('p', { class: 'ttc-back' }, h('a', { href: '#' + p.part }, '← ' + p.label)),
			h('div', { class: 'ttc-row ttc-between ttc-head' }, h('h2', {}, $t('Lidgelden')), h('div', { class: 'ttc-row' }, seasons.length > 0 && pick,
				plans.write && btn($t('Soort lidgeld toevoegen'), async () => editor(plans, null, refresh, { title: $t('Nieuw soort lidgeld'), start: { season: season() } }), 'primary'))),
			...notes(p),
			seasons.length > 0 && h('section', { class: 'ttc-card' }, h('dl', { class: 'ttc-facts' }, fact($t('Aangerekend'), euro(sum(all, (d) => d.amount_cents))), fact($t('Betaald'), euro(sum(all, (d) => d.paid_cents || 0))), fact($t('Nog te betalen'), euro(sum(all.filter((f) => f.data.state === 'open'), (d) => Math.max(0, d.amount_cents - (d.paid_cents || 0))))))),
			!seasons.length && h('p', { class: 'ttc-muted' }, $t('Maak eerst een soort lidgeld, bijvoorbeeld “Jeugd competitie”. Daarna reken je het aan aan de leden.')),
			...shown.map((plan) => {
				const list = mine(plan).sort((a, b) => Number(a.data.state !== 'open') - Number(b.data.state !== 'open') || by((f) => fullName(people.get(f.data.player)))(a, b))
				return h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, plans.write ? h('button', { type: 'button', class: 'ttc-plain', onclick: () => editor(plans, plan, refresh) }, plan.data.name) : plan.data.name),
					plans.write && btn($t('Leden aanrekenen'), async () => addTo(plan))),
					h('p', { class: 'ttc-muted ttc-small' }, $t`${euro(plan.data.amount_cents)} · ${list.filter((f) => f.data.state !== 'open').length} van ${list.length} betaald${plan.data.due_date ? $t(' · tegen ') + val(plans, plan, 'due_date') : ''}`),
					table(fee, list, [[$t('Lid'), (f) => fullName(people.get(f.data.player))], [$t('Status'), feeTag], [$t('Betaald op'), (f) => val(fee, f, 'paid_on'), 'opt'], [$t('Mededeling'), (f) => f.data.reference || '–', 'opt'], [$t('Bedrag'), (f) => euro(f.data.amount_cents), 'num']],
						(f) => settleFee(p, people.get(f.data.player), f, refresh), $t('Nog aan niemand aangerekend.')))
			}),
			h('p', { class: 'ttc-muted ttc-small' }, $t('Betaalt een lid met de gestructureerde mededeling, dan wordt het lidgeld vanzelf op betaald gezet als je het bankafschrift inleest bij Boekhouding.'))].filter(Boolean)
	}
	VIEWS.player = {
		add: $t('Lid toevoegen'), open: 'page', title: fullName, sort: by(fullName), new: newMember, page: memberPage, face: (r) => rank(r, true), under: (p, r) => [!r.data.active && $t('Niet actief'), age(r) !== null && $t`${age(r)} jaar`, kindOf(p, r) !== '–' && kindOf(p, r), cardOf(p, r)?.data.city].filter(Boolean).join(' · '), quick: (p, r) => { const c = cardOf(p, r)?.data || {}, t = c.mobile || c.phone, m = c.email; return [t && h('a', { class: 'ttc-quick', href: 'tel:' + t.replace(/[^\d+]/g, '') }, icon('phone'), $t('Bellen')), m && h('a', { class: 'ttc-quick', href: 'mailto:' + m }, icon('mail'), $t('E-mail')), p.write && btn($t('Aansluitingsformulier'), async () => entry.make(entry.fromMember(r, c, of(p, 'guardian', r))))] }, subs: { lidgelden: feesPage, formulier: () => entry.settings() },
		columns: (p) => [[$t('Naam'), (r) => h('span', { class: 'ttc-who' }, rank(r), h('span', {}, fullName(r), !r.data.active && h('span', { class: 'ttc-muted ttc-small' }, $t(' (niet actief)')), h('span', { class: 'ttc-phone ttc-muted ttc-small' }, [age(r) !== null && $t`${age(r)} jaar`, cardOf(p, r)?.data.mobile].filter(Boolean).join(' · '))))], [$t('Statuut'), (r) => kindOf(p, r), 'opt'],
			[$t('Leeftijd'), (r) => age(r) ?? '–', 'opt num'], [$t('Gemeente'), (r) => cardOf(p, r)?.data.city || '–', 'opt'], [$t('Gsm'), (r) => cardOf(p, r)?.data.mobile || cardOf(p, r)?.data.phone || '–', 'opt'], [$t('Lidgeld'), (r) => { const f = feesNow(p, r); return f.length ? feeTag(f.find((x) => x.data.state === 'open') || f[0]) : '–' }]],
		filter: [$t('Ook niet-actieve tonen'), (r) => !r.data.active],
		chips: (p) => [[$t('Jeugd'), (r) => age(r) !== null && age(r) < 18], [$t('Volwassenen'), (r) => age(r) !== null && age(r) >= 18], [$t('Lidgeld nog te betalen'), (r) => feesNow(p, r).some((f) => f.data.state === 'open')], [$t('Zonder lidgeld'), (r) => plansOf(p).some((x) => x.data.season === season()) && !feesNow(p, r).length]],
		text: (p, r) => [...Object.values(cardOf(p, r)?.data || {}), ...of(p, 'guardian', r).flatMap((g) => Object.values(g.data))].filter((x) => typeof x === 'string').join(' '),
		get note() { return start.alone ? '' : $t('Van leden met een federatienummer komen naam en klassement elke nacht van de federatie.') },
		get wipe() { return start.alone ? $t('Is dit lid gestopt? Kies dan “Naar oud-leden”, zo blijft alles bewaard. Wissen haalt alles over dit lid meteen en voorgoed weg: de ledenkaart, de ouders en de lidgelden. De boekingen blijven staan, zonder naam.') : $t('Is dit lid gestopt? Zet dan “Actief lid” uit, zo blijft alles bewaard. Wissen haalt alles over dit lid weg: hier meteen, met de ledenkaart, en in de app na 30 dagen. Tot dan kan de clubverantwoordelijke het in de app nog tegenhouden, maar de ledenkaart komt niet terug.') },
		sum: (p) => {
			const now = p.records.filter((r) => r.data.active), count = (l) => l.length
			return $t`${count(now)} actieve leden, ${count(now.filter((r) => age(r) !== null && age(r) < 18))} jonger dan 18` + (count(now.filter((r) => age(r) === null)) ? $t`, ${count(now.filter((r) => age(r) === null))} zonder geboortedatum` : '')
		},
		tools: (p, refresh, visible) => [
			p.children.fee_plan && btn($t('Lidgelden'), async () => go(p.part + '/lidgelden')),
			menu($t('Meer'), p.write && p.children.member_fee && btn($t('Attest voor het ziekenfonds'), more.attest), p.write && btn($t('Aansluitingsformulier'), async () => go('player/formulier')), btn($t('E-mailadressen kopiëren'), async () => {
				const no = visible().filter((r) => cardOf(p, r)?.data.consent_email === 'no'), yes = visible().filter((r) => !no.includes(r))
				const mails = [...new Set(yes.flatMap((r) => mailsOf(p, r)))], none = yes.filter((r) => !mailsOf(p, r).length)
				const area = h('textarea', { rows: 5, readonly: true, value: mails.join('; ') })
				ask(`${mails.length} e-mailadressen`, [h('p', {}, $t('Van de leden in de lijst, met hun ouders. Plak ze in “bcc”, dan zien leden elkaars adres niet.')), area,
					no.length > 0 && h('p', { class: 'ttc-small' }, $t`Niet mee, want geen toestemming voor e-mails: ${no.map(fullName).join(', ')}`), none.length > 0 && h('p', { class: 'ttc-small' }, $t`Zonder e-mailadres: ${none.map(fullName).join(', ')}`)],
				[[$t('Kopiëren'), async () => { area.select(); try { await navigator.clipboard.writeText(area.value) } catch { document.execCommand('copy') } say($t('Gekopieerd.')) }, 'primary']])
			}),
			btn($t('Lijst voor Excel'), async () => {
				const c = child(p, 'member_card'), fields = c ? c.fields.filter((f) => f.type !== 'ref') : []
				download($t`leden-${today()}.csv`, [[$t('Familienaam'), $t('Voornaam'), $t('Geboortedatum'), $t('Federatienummer'), $t('Klassement'), $t('Statuut'), $t('Actief'), ...fields.map((f) => f.label)],
					...visible().map((r) => [r.data.last_name, r.data.first_name, r.data.birth_date, r.data.member_number, r.data.ranking, kindOf(p, r).replace('–', ''), val(p, r, 'active'), ...fields.map((f) => { const v = cardOf(p, r)?.data[f.name]; return v === null || v === undefined ? '' : f.type === 'date' ? v : show(f, v) })])])
			}),
			p.write && btn($t('Ledenlijst inlezen'), async () => readMembers(refresh)))],
	}
	VIEWS.member_past = {
		add: $t('Oud-lid toevoegen'), open: 'page', title: fullName, sort: by(fullName),
		columns: (p) => [[$t('Naam'), (r) => h('span', { class: 'ttc-who' }, rank(r), h('span', {}, fullName(r)))], [$t('Geboortedatum'), (r) => val(p, r, 'birth_date'), 'opt'], [$t('Soort lid'), (r) => val(p, r, 'statute'), 'opt'], [$t('Gemeente'), (r) => val(p, r, 'city'), 'opt'], [$t('Gsm'), (r) => val(p, r, r.data.mobile ? 'mobile' : 'phone'), 'opt'], [$t('Uitgeschreven op'), (r) => val(p, r, 'left_on')]],
		sum: (p) => { const none = p.records.filter((r) => !r.data.left_on).length; return $t`${p.records.length} oud-leden` + (none ? $t`, ${none} zonder uitschrijfdatum` : '') },
		page: (p, r) => [facts(p, r, p.fields.filter((f) => r.data[f.name] || ['birth_date', 'left_on'].includes(f.name)).map((f) => f.name)),
			p.write && start.parts.some((x) => x.part === 'player' && x.level === 'write') && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('p', {}, $t`Komt ${r.data.first_name} terug? Dan verhuist deze persoon naar Leden${start.alone ? '' : $t(', en dus ook naar de app')}.`), btn($t('Weer lid maken'), async () => comeBack(r))))],
		wipe: $t('Alles over dit oud-lid wordt meteen gewist. Dat kan niet terug.'),
		tools: (p, refresh, visible) => [
			menu($t('Meer'), btn($t('Lijst voor Excel'), async () => download($t`oud-leden-${today()}.csv`, [p.fields.map((f) => f.label), ...visible().map((r) => p.fields.map((f) => { const v = r.data[f.name]; return v === null || v === undefined ? '' : f.type === 'date' ? v : show(f, v) }))])),
			p.write && btn($t('Oud-leden inlezen'), async () => readPast(refresh)))],
	}
	const viewOf = (p) => VIEWS[p.part] || { columns: p.fields.filter((f) => f.type !== 'ref' && !f.long).slice(0, 7).map((f) => f.name), sort: by((r) => r.data[p.fields[0].name]) }
	const facts = (p, r, names) => h('section', { class: 'ttc-card' }, h('dl', { class: 'ttc-facts' }, names.map((n) => fieldOf(p, n)).filter(Boolean).map((f) => h('div', {}, h('dt', {}, f.label), h('dd', { class: 'ttc-text' }, link(f, r.data[f.name]))))))
	const table = (p, list, columns, open, empty) => {
		const cols = columns.filter((c) => typeof c !== 'string' || fieldOf(p, c)).map((c) => {
			if (typeof c !== 'string') return { label: c[0], cell: c[1], cls: c[2] }
			const f = fieldOf(p, c)
			return { label: f.label, cell: (r) => show(f, r.data[c]), cls: f.type === 'int' || f.type === 'money' ? 'num' : c === 'bought_on' ? 'opt' : null }
		})
		// On a phone a table with much in it shows every record as a few lines.
		const seen = cols.filter((c) => !/opt/.test(c.cls || '')), stack = seen.length > 3 || (seen.length === 3 && !seen.some((c) => /num/.test(c.cls || '')))
		return h('div', { class: 'ttc-scroll' }, h('table', { class: stack ? 'ttc-stack' : null }, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.cls }, c.label)))),
			h('tbody', {}, list.length ? list.map((r) => h('tr', { class: 'click', onclick: () => open(r) }, cols.map((c, n) => h('td', { class: c.cls, 'data-l': n ? c.label : null }, n === 0 ? [h('button', { type: 'button' }, c.cell(r)), ' ', onTheWay(r)] : c.cell(r)))))
				: h('tr', {}, h('td', { colspan: cols.length, class: 'ttc-muted' }, empty)))))
	}
	const copyText = async (t) => { try { await navigator.clipboard.writeText(t) } catch { throw new Error($t('Kopiëren lukt niet in deze browser. Selecteer de tekst zelf.')) } say($t('Gekopieerd.')) }
	const cardOfPart = (title, button, ...rest) => h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, title), button), ...rest)
	const events1 = window.ttcEvents({ h, api, btn, say, ask, editor, child, menu, show, by, today, go, euro, cents, download, start: () => start })
	const more = window.ttcMore({ h, api, btn, run, say, ask, editor, child, table, show, by, today, choose, euro, cents, copy: copyText, download, base, start: () => start, card: cardOfPart, fieldOf })
	Object.assign(VIEWS, window.ttcClub({ h, api, btn, run, say, ask, editor, child, table, show, by, today, go, sub, choose, download, euro, cents, base, money, fieldOf }))
	const entry = window.ttcEntry({ pad: more.pad, picture: more.picture, h, api, btn, ask, say, today, go, card: cardOfPart })
	const people = window.ttcPeople({ h, api, btn, say, ask, main, page, choose, code: async (who) => (await api('POST', 'door/codes', { who: [who] })), send: (...x) => join.send(...x), base })
	const trainers = window.ttcTrainers({ start: () => start, go, choose, h, api, btn, say, ask, editor, by, today, show, card: cardOfPart, send: (...x) => join.send(...x) })
	const join = window.ttcJoin({ entry, h, api, btn, say, ask, editor, child, table, show, by, today, go, copy: copyText, base, start: () => start, card: cardOfPart })
	Object.assign(VIEWS, join.views, trainers.views)
	const drills = window.ttcDrills({ h, api, btn, run, say, ask, editor, show, by, today, go, base, start: () => start })
	Object.assign(VIEWS, drills.views, window.ttcSport({ week: join.week, preparation: drills.preparation, advice: drills.advice, lineup: window.ttcLineup, main: () => main, h, api, btn, run, say, ask, editor, child, table, menu, show, by, today, go, sub, choose, download, start: () => start }))

	// --- chat: its own page, for it has no records ---
	const talk = window.ttcTalk({ h, api, say, options: (title, acts) => acts.length && ask(title, null, acts), form: (title, body, text, f) => ask(title, body, [[text, f, 'primary']]) })
	const drawChat = async () => {
		const got = await api('GET', 'chat'), id = decodeURIComponent(location.hash.slice(1).split('/')[1] || '')
		if (page() !== 'chat') return
		const open = (x) => go('chat/' + encodeURIComponent(x))
		const side = h('div', { class: 'ttc-card' }), reports = got.reports || []
		const fill = (chats) => side.replaceChildren(h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Gesprekken')), btn($t('Nieuw gesprek'), async () => { const w = (await api('GET', 'chat/start')).with, d = talk.people(w, (x) => { d.closest('dialog').close(); open(x) }); ask($t('Gesprek met een speler'), d, []) })), chats.length ? talk.list(chats, open) : h('p', { class: 'ttc-muted' }, $t('Er zijn nog geen groepen of ploegen met spelers.')))
		fill(got.chats)
		const report = (r) => h('div', { class: 'ttc-issue' }, h('p', {}, h('strong', {}, r.name), h('span', { class: 'ttc-muted ttc-small' }, ` ${r.where}, ${talk.dayText(r.at)} ${talk.hour(r.at)}`)), h('p', { class: 'ttc-text', style: 'margin:6px 0 10px' }, r.text), h('div', { class: 'ttc-row' },
			!r.hidden_by && btn($t('Verbergen'), async () => { await api('POST', 'chat/hide', { message: r.id }); await drawChat() }, 'primary'), btn(r.hidden_by ? $t('Afgehandeld') : $t('Is in orde'), async () => { await api('POST', 'chat/settle', { message: r.id }); await drawChat() })))
		const care = got.reports && h('section', { class: 'ttc-card' }, h('h3', {}, $t('Gemelde berichten')), reports.length ? reports.map(report) : h('p', { class: 'ttc-muted' }, $t('Er is niets gemeld.')))
		if (!got.trainer) return main.replaceChildren(h('div', { class: 'ttc-head' }, h('h2', {}, $t('Chat'))), care)
		const title = h('h3', {}, ' '), sub = h('p', { class: 'ttc-muted ttc-small' }), mute = h('div')
		const box = id && id !== 'meldingen' && h('section', { class: 'ttc-card ttc-talk' }, h('div', { class: 'ttc-row ttc-between ttc-talk-head' }, h('div', {}, title, sub), mute), talk.view(id, (m, again) => {
			title.textContent = m.title
			sub.textContent = m.readers
			mute.replaceChildren(btn(m.muted ? $t('Meldingen aan') : $t('Meldingen uit'), async () => { await api('POST', 'chat/set', { chat: id, muted: !m.muted }); await again() }))
		}))
		main.replaceChildren(...[h('div', { class: 'ttc-head' }, h('h2', {}, $t('Chat')), h('p', { class: 'ttc-muted' }, $t('Ouders lezen altijd mee met wie jonger is dan 18.'))), care && reports.length > 0 && care, box ? h('div', { class: 'ttc-chat open' }, side, box) : h('div', { class: 'ttc-chat' }, side), care && !reports.length && !box && care].filter(Boolean))
		if (box) setTimeout(() => api('GET', 'chat').then((x) => fill(x.chats)).catch(() => {}), 1200)
		const t = setInterval(() => { if (!side.isConnected) return clearInterval(t); if (!document.hidden && !document.querySelector('dialog[open]')) api('GET', 'chat').then((x) => fill(x.chats)).catch(() => {}) }, 15000)
	}

	let search = ''
	let all = false
	let chip = null
	const notes = (p) => [
		...(p.status !== 'ok' ? [h('p', { class: 'ttc-note' }, (p.message || $t('Dit onderdeel is nog niet gesynchroniseerd.')) + $t(' Je kunt hier voortwerken: je wijzigingen worden later verwerkt.'))] : []),
		...(p.direction === 'in' ? [h('p', { class: 'ttc-note' }, start.alone ? $t('Deze gegevens komen uit de Tafeltennis App. Er komen er geen meer bij.') : $t('Dit onderdeel wijzig je in de app. Hier kun je alleen kijken.'))] : [])]
	const drawPart = (p) => {
		if (page() !== p.part) return
		const v = viewOf(p)
		const refresh = async () => { drawPart(await api('GET', 'part/' + p.part)); sync(p.part) }
		if (v.subs?.[sub()]) return main.replaceChildren(...v.subs[sub()](p, refresh, () => drawPart(p)))
		if (sub() && v.page) {
			const r = p.records.find((x) => x.id === sub())
			if (!r) return go(p.part)
			const first = p.fields.find((f) => f.type !== 'ref')
			return main.replaceChildren(
				h('p', { class: 'ttc-back' }, h('a', { href: '#' + p.part }, '← ' + p.label)),
				h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', { class: 'ttc-who' }, v.face?.(r), h('div', {}, h('h2', {}, v.title ? v.title(r) : show(first, r.data[first.name]), ' ', onTheWay(r)), v.under && h('p', { class: 'ttc-muted' }, v.under(p, r)))),
					h('div', { class: 'ttc-row' }, v.quick?.(p, r), btn(p.write ? $t('Wijzigen') : $t('Alles bekijken'), async () => editor(p, r, refresh, { title: v.title?.(r), deleted: async () => { go(p.part) } })))),
				...notes(p), ...v.page(p, r, refresh).filter(Boolean))
		}
		const partFor = (name) => name === p.part ? p : p.children[name]
		const attention = p.issues.length ? [h('section', { class: 'ttc-card' }, h('h3', {}, $t`Aandacht nodig (${p.issues.length})`), p.issues.map((i) => issueCard(i, partFor(i.part)?.fields.find((f) => f.name === i.field), refresh)))] : []
		const bin = p.bin.length ? [h('details', { style: 'margin-top:24px' }, h('summary', {}, $t`Prullenbak (${p.bin.length})`), h('p', { class: 'ttc-muted ttc-small' }, $t('Blijft 30 dagen bewaard.')),
			p.bin.map((r) => h('div', { class: 'ttc-row ttc-between ttc-issue' }, h('span', {}, h('strong', {}, r.title), h('span', { class: 'ttc-muted ttc-small' }, $t` gewist door ${r.changed_by || $t('onbekend')}, ${when(r.deleted_at)}`)),
				p.write && btn($t('Terugzetten'), async () => { await api('POST', `part/${r.part}/record/${r.id}/restore`); await refresh() }))))] : []
		if (v.list && sub()) return main.replaceChildren(...v.list(p, refresh, () => drawPart(p)).filter(Boolean))
		if (v.list) return main.replaceChildren(...v.list(p, refresh, () => drawPart(p), [...notes(p), ...attention]).filter(Boolean), ...bin)
		const open = (r) => v.open === 'page' ? go(p.part + '/' + r.id) : editor(p, r, refresh)
		const columns = typeof v.columns === 'function' ? v.columns(p) : v.columns
		const list = h('div')
		const listed = p.records.filter((r) => all || !v.filter || !v.filter[1](r))
		const chips = v.chips?.(p) || []
		let found = []
		const fill = () => {
			const q = search.toLowerCase()
			found = p.records.filter((r) => (!q || v.title?.(r).toLowerCase().includes(q) || v.text?.(p, r).toLowerCase().includes(q) || p.fields.some((f) => f.type !== 'ref' && show(f, r.data[f.name]).toLowerCase().includes(q))) && (all || q || !v.filter || !v.filter[1](r)) && (chip === null || chips[chip]?.[1](r))).sort(v.sort)
			list.replaceChildren(table(p, found, columns, open, q ? $t('Niets gevonden.') : $t('Nog niets.')))
		}
		const find = h('input', { type: 'search', class: 'ttc-search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken'), value: search, oninput: (e) => { search = e.target.value; fill() } })
		const more = v.filter && p.records.some(v.filter[1]) && h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: all, onchange: (e) => { all = e.target.checked; drawPart(p) } }), v.filter[0])
		const pick = (n, text, count) => h('button', { type: 'button', class: 'ttc-chip', 'aria-pressed': String(chip === n), onclick: () => { chip = chip === n ? null : n; drawPart(p) } }, text, h('span', {}, count))
		const picks = chips.map(([text, test], n) => [n, text, listed.filter(test).length]).filter((x) => x[2] > 0 || chip === x[0])
		fill()
		main.replaceChildren(
			h('div', { class: 'ttc-row ttc-between ttc-head' },
				h('div', {}, h('h2', {}, p.label), v.sum && h('p', {}, v.sum(p)), h('p', { class: 'ttc-muted ttc-small' }, [!v.sum && $t`${listed.length} in de lijst`, p.own ? !start.alone && $t('staat alleen in Nextcloud') : $t('gelijk met de app: ') + when(p.last_sync)].filter(Boolean).join(' · '))),
				h('div', { class: 'ttc-row' }, v.tools?.(p, refresh, () => found), p.write && btn(v.add || $t('Toevoegen'), async () => v.new ? v.new(p, refresh) : editor(p, null, refresh, { hide: v.hideNew }), 'primary'))),
			h('div', { class: 'ttc-row ttc-find' }, find, picks.length > 0 && h('div', { class: 'ttc-chips' }, pick(null, $t('Alle'), listed.length), picks.map((x) => pick(...x))), more),
			...notes(p),
			...attention,
			h('div', { class: 'ttc-sheet' }, list),
			...bin)
	}
	const sync = async (part) => {
		if (start.alone) return // there is no app to compare with, so what was just read is right
		try {
			const old = known.get('part/' + part)?.json, p = await api('POST', `part/${part}/sync`)
			if (p === old) return
			if (sub() !== 'afschrift' && !main.querySelector('dialog, .ttc-more[open]') && !['SELECT', 'INPUT'].includes(main.contains(document.activeElement) ? document.activeElement.tagName : '')) drawPart(p) // never under someone's hands
		} catch { /* the page keeps what it shows */ }
	}

	// --- managing the link ---
	const RIGHT = { '': $t('geen toegang'), read: $t('bekijken'), write: $t('wijzigen') }
	const ACTIONS = { linked: $t('gekoppeld aan een account van Nextcloud'), unlinked: $t('losgekoppeld van een account van Nextcloud'), member: $t('groepen gewijzigd'), filled: $t('leden van de groep gewijzigd'), group: $t('groep gemaakt'), bound: $t('groep gekoppeld aan Nextcloud'), ungroup: $t('groep gewist'), rights: $t('rechten van de groep gewijzigd'), vttl_plan: $t('Tijden voor de VTTL gewijzigd'), vttl: $t('Clubnummer van de federatie bewaard'), alone: $t('Club werkt zonder de Tafeltennis App'), codes: $t('codes gemaakt'), closed: $t('toegang ingetrokken'), door_open: $t('Toegang voor leden geopend'), door_shut: $t('Toegang voor leden gesloten'), created: $t('toegevoegd'), changed: $t('gewijzigd'), deleted: $t('gewist'), restored: $t('teruggezet'), decided: $t('gekozen'), bank: $t('afschrift ingelezen'), journal: $t('dagboek ingelezen'), connected: $t('Verbinding gemaakt'), members: $t('ledenlijst ingelezen'), left: $t('naar oud-leden verhuisd'), disconnected: $t('Verbinding verbroken'), settings: $t('instellingen gewijzigd'), field: $t('nieuw veld in gebruik'), compare: $t('alles opnieuw vergeleken'), adapt: $t('velden aangepast aan de app') }
	const drawAdmin = (a) => {
		if (page() !== 'koppeling') return
		const partOf = (name) => a.parts.find((p) => p.part === name)
		const refresh = () => redraw(api('GET', 'admin'))
		const redraw = async (promise) => { const got = await promise; start = await api('GET', 'start'); drawAdmin(got); drawNav() }

		const url = h('input', { type: 'url', required: true, value: a.url || 'https://trainersapp-eight.vercel.app' })
		const key = h('input', { type: 'password', required: true, autocomplete: 'off', placeholder: 'ttk_…' })
		const connect = h('button', { type: 'submit', class: 'primary' }, a.connected ? $t('Nieuwe sleutel gebruiken') : $t('Verbinden'))
		const form = h('form', { onsubmit: (e) => run(connect, () => redraw(api('POST', 'admin/connect', { url: url.value, key: key.value })))(e) },
			h('div', { class: 'ttc-grid' }, h('label', {}, $t('Adres van de app'), url), h('label', {}, $t('Sleutel'), key)),
			h('p', { class: 'ttc-muted ttc-small', style: 'margin:10px 0' }, $t('Maak de sleutel in de Tafeltennis App: Club, Koppeling met Nextcloud. Ze wordt hier versleuteld bewaard.')), connect)

		const state = (p) => [
			p.enabled && p.message && h('p', { class: 'ttc-note bad', style: 'margin:12px 0 0' }, $tx(p.message)),
			h('p', { class: 'ttc-muted', style: 'margin:8px 0 14px' }, p.parent && h('strong', {}, p.label + ': '), p.part === 'chat' ? $t('Alleen in Nextcloud') : p.own ? `${p.count_cloud}${start.alone ? '' : $t(', alleen in Nextcloud')}${p.bin ? $t` · prullenbak: ${p.bin}` : ''}` : $t`App: ${p.count_app ?? '–'} · Nextcloud: ${p.count_cloud} · onderweg naar de app: ${p.waiting} · prullenbak: ${p.bin}`, !p.parent && !p.own && $t` · laatst gelijk: ${when(p.last_sync)}`),
			p.enabled && p.status === 'changed' && h('p', { style: 'margin-top:10px' }, btn($t('Verdergaan met de velden van de app'), () => redraw(api('POST', `admin/part/${p.part}/adapt`)))),
			p.new_fields.map((f) => h('div', { class: 'ttc-note ttc-row ttc-between' }, h('span', {}, $t('De app heeft een nieuw veld: '), h('strong', {}, f.label)), btn($t('In gebruik nemen'), () => redraw(api('POST', `admin/part/${p.part}/field`, { name: f.name })))))]
		// Everything that comes from the federation: what, how much, when and where it is kept.
		const vttl = () => {
			const club = h('input', { type: 'text', maxlength: 12, placeholder: $t('bijvoorbeeld LK092'), value: a.vttl.club }), kept = h('div'), going = h('p', { class: 'ttc-small', role: 'status' })
			const left = (n) => n === null ? $t('De cijfers van de spelers moeten nog opgehaald worden.') : n > 0 ? $t`Nog ${n} ${n === 1 ? $t('vraag') : $t('vragen')} aan de federatie over de cijfers van de spelers. Dat gaat vanzelf verder, ook als je deze pagina sluit.` : ''
			const draw = (k) => {
				kept.replaceChildren(...[h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, $t('Wat')), h('th', { class: 'num' }, $t('Aantal')), h('th', {}, $t('Laatst opgehaald')), h('th', { class: 'opt' }, $t('Bewaard in')))), h('tbody', {}, k.rows.map((r) => h('tr', {}, h('td', {}, $tx(r.what)), h('td', { class: 'num' }, r.count.toLocaleString($loc)), h('td', {}, r.at ? when(r.at * 1000) : $t('Nog niet')), h('td', { class: 'opt' }, h('code', {}, r.table))))))),
					h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, $t`Alles staat in de databank van Nextcloud, in de tabellen hierboven. Het blijft daar staan, ook als de federatie het later niet meer geeft.${k.since ? $t` De partijen gaan terug tot ${k.since}.` : ''}`),
					h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:6px' }, $t`Leden worden herkend aan hun federatienummer: ${k.members} actieve leden hebben er een. Er gaat niets van de club naar de federatie, behalve het clubnummer en die nummers om te kunnen zoeken.`)])
				going.textContent = left(k.left)
			}
			if (a.vttl.club) api('GET', 'admin/figures').then(draw).catch((e) => { kept.textContent = e.message })
			const fetchAll = async () => {
				const v = club.value.trim()
				if (!v && !a.vttl.club) { club.focus(); throw new Error($t('Typ eerst het clubnummer in het vak, bijvoorbeeld LK092.')) }
				going.textContent = $t('Ploegen, wedstrijden en stand ophalen…')
				let got
				try { got = await api('POST', 'admin/vttl', { club: v }) } catch (e) { going.textContent = ''; throw e }
				if (!v) { await redraw(Promise.resolve(got)); return say($t('Het clubnummer is weg. Er wordt niets meer opgehaald.')) }
				going.textContent = $t('Cijfers van de spelers ophalen…')
				let k = await api('POST', 'admin/figures', { again: true })
				while (k.left > 0 && kept.isConnected) { draw(k); k = await api('POST', 'admin/figures', {}) }
				if (kept.isConnected) { await redraw(Promise.resolve(got)); say($t('Alles van de federatie is opgehaald.')) }
			}
			const list = (label, options, value) => { const s = h('select', { 'aria-label': label }, options.map(([v, t]) => h('option', { value: String(v) }, t))); s.value = String(value); return s }
			const plan = a.vttl.plan, every = list($t('Live stand: hoe vaak'), [[5, $t('Elke 5 minuten')], [10, $t('Elke 10 minuten')], [15, $t('Elke 15 minuten')], [30, $t('Elke 30 minuten')], [60, $t('Elk uur')], [0, $t('Niet ophalen')]], plan.live.every), before = list($t('Live stand: vanaf wanneer'), [[0, $t('vanaf de start')], [15, $t('vanaf 15 min. ervoor')], [30, $t('vanaf 30 min. ervoor')], [60, $t('vanaf 1 uur ervoor')]], plan.live.before)
			const moments = [['matches', $t('Wedstrijden, uitslagen en stand')], ['points', $t('Punten en sterktelijst')], ['games', $t('Partijen en cijfers van de spelers')]].map(([k, text]) => {
				const on = list($t`${text}: wanneer`, [['day', $t('Elke dag')], ...[$t('maandag'), $t('dinsdag'), $t('woensdag'), $t('donderdag'), $t('vrijdag'), $t('zaterdag'), $t('zondag')].map((d, n) => [n + 1, $t`Elke ${d}`]), ['never', $t('Niet vanzelf')]], plan[k].on), hour = list($t`${text}: hoe laat`, Array.from({ length: 24 }, (_, n) => [n, $t`om ${n} uur`]), plan[k].hour)
				const off = () => { hour.disabled = on.value === 'never' }
				on.addEventListener('change', off); off()
				return { k, text, on, hour }
			})
			const liveOff = () => { before.disabled = every.value === '0' }
			every.addEventListener('change', liveOff); liveOff()
			const times = h('details', { style: 'margin-bottom:14px' }, h('summary', {}, $t('Wanneer ophalen?')),
				h('div', { class: 'ttc-times' }, h('span', {}, $t('Live stand op de wedstrijddag, tot de uitslag afgesloten is')), every, before, moments.map((m) => [h('span', {}, m.text), m.on, m.hour])),
				h('p', { class: 'ttc-muted ttc-small', style: 'margin:0 0 10px' }, $t('Nextcloud kijkt om de vijf minuten of er iets moet gebeuren, dus het kan enkele minuten later zijn.')),
				btn($t('Tijden bewaren'), async () => { await redraw(api('POST', 'admin/vttl/plan', { plan: { live: { every: Number(every.value), before: Number(before.value) }, ...Object.fromEntries(moments.map((m) => [m.k, { on: m.on.value, hour: Number(m.hour.value) }])) } })); say($t('Bewaard.')) }))
			return h('section', { class: 'ttc-card', id: 'ttc-vttl' }, h('h3', {}, $t('Synchronisatie met de VTTL')),
				h('p', { style: 'margin-bottom:12px' }, $t('Club haalt vanzelf op wat de tafeltennisfederatie van onze club weet. Er is geen wachtwoord nodig.')),
				h('div', { class: 'ttc-row', style: 'margin-bottom:12px;align-items:flex-end' }, h('label', {}, $t('Clubnummer bij de federatie'), club), btn(a.vttl.club ? $t('Nu ophalen') : $t('Bewaren en ophalen'), fetchAll, 'primary')),
				a.vttl.error && h('p', { class: 'ttc-error' }, $tx(a.vttl.error)), going, a.vttl.club && times, kept)
		}
		const part = (p) => {
			const kids = a.parts.filter((x) => x.parent === p.part)
			const worst = [p, ...kids].find((x) => x.status !== 'ok') || p
			const on = h('input', { type: 'checkbox', checked: p.enabled })
			const dir = h('select', { 'aria-label': $t('Richting') }, h('option', { value: 'both' }, $t('In twee richtingen')), h('option', { value: 'in' }, $t('Alleen van de app naar Nextcloud')), p.lead && h('option', { value: 'lead' }, $t('Alleen in Nextcloud beheren')))
			dir.value = p.led ? 'lead' : p.direction
			const levels = a.groups.map((g) => {
				const s = h('select', { 'aria-label': $t('Toegang voor ') + g.name }, h('option', { value: '' }, $t('Geen toegang')), h('option', { value: 'read' }, p.part === 'chat' ? $t('Gemelde berichten opvolgen') : $t('Bekijken')), h('option', { value: 'write' }, p.part === 'chat' ? $t('Meechatten als trainer') : $t('Bekijken en wijzigen')))
				s.value = p.access[g.id] || ''
				return [g, s]
			})
			return h('section', { class: 'ttc-card' },
				h('div', { class: 'ttc-row ttc-between' }, h('h3', { style: 'margin:0' }, p.label), p.enabled ? tag(worst.status) : h('span', { class: 'ttc-tag' }, $t('Uit'))),
				[p, ...kids].map(state),
				h('div', { class: 'ttc-row', style: 'margin-bottom:14px' }, h('label', { class: 'inline' }, on, p.own ? $t('Gebruiken') : $t('Koppelen')), p.own ? null : p.readonly ? h('span', { class: 'ttc-muted' }, $t('Alleen van de app naar Nextcloud')) : h('div', { style: 'width:280px' }, dir)),
				p.lead && h('p', { class: 'ttc-muted ttc-small', style: 'margin:-6px 0 14px' }, $t('Bij “Alleen in Nextcloud beheren” toont de app een verwijzing naar hier. Wijzigen kan daar dan niet meer. Er wordt niets gewist, en je kunt altijd terug.')),
				p.part === 'ic_team' && p.enabled && h('p', { style: 'margin-bottom:14px' }, $t('Het clubnummer en wat er van de federatie komt, staan bovenaan bij “Synchronisatie met de VTTL”.')),
				h('details', { open: !p.enabled }, h('summary', {}, $t('Wie mag dit zien of wijzigen?')),
					h('p', { class: 'ttc-muted ttc-small', style: 'margin:6px 0 10px' }, p.part === 'chat' ? $t('Trainers chatten mee met de groepen en ploegen. Wie gemelde berichten opvolgt, ziet alleen die berichten. Leden en ouders chatten via “Toegang leden”. Kies minstens één groep voor elk.') : p.strict ? $t('Dit is gevoelig. Ook een beheerder ziet het pas als een groep waar die in zit hier toegang heeft.') : [$t('Beheerders van Nextcloud mogen altijd alles.'), p.part === 'ic_team' && ' ' + $t('Wie de vergaderingen van het bestuur mag zien, mag ook altijd ploegen opstellen.')]),
					h('div', { class: 'ttc-access' }, levels.map(([g, s]) => [h('span', {}, g.name), s]))),
				h('div', { class: 'ttc-row', style: 'margin-top:16px' },
					btn($t('Bewaren'), () => redraw(api('POST', `admin/part/${p.part}`, { enabled: on.checked, direction: dir.value, access: Object.fromEntries(levels.filter(([, s]) => s.value).map(([g, s]) => [g.id, s.value])) })), 'primary'),
					p.enabled && !p.own && btn($t('Alles opnieuw vergelijken'), () => redraw(api('POST', `admin/part/${p.part}/compare`)))))
		}

		const logRow = (l) => {
			const p = partOf(l.part)
			const changes = l.detail && l.action !== 'settings' && p ? Object.entries(l.detail).map(([k, [o, n]]) => {
				const f = p.fields.find((x) => x.name === k)
				return h('div', { class: 'ttc-small' }, `${f?.label || k}: `, h('span', { class: 'ttc-old' }, short(f, o)), ' ', short(f, n))
			}) : ['member', 'filled'].includes(l.action) ? h('div', { class: 'ttc-small' }, [l.detail?.in?.length && $t`In: ${l.detail.in.join(', ')}`, l.detail?.uit?.length && $t`Uit: ${l.detail.uit.join(', ')}`].filter(Boolean).join('. '))
				: l.action === 'rights' ? Object.entries(l.detail || {}).map(([k, [o, n]]) => h('div', { class: 'ttc-small' }, `${k}: `, h('span', { class: 'ttc-old' }, RIGHT[o]), ' ', RIGHT[n])) : null
			return h('tr', {}, h('td', { style: 'white-space:nowrap' }, when(l.at)), h('td', {}, l.actor || '–'), h('td', { class: 'opt' }, l.side === 'app' ? $t('App') : $t('Nextcloud')), h('td', {}, l.title ? [h('strong', {}, l.title), ' '] : null, ACTIONS[l.action] || l.action, changes))
		}

		main.replaceChildren(...[
			a.alone ? h('div', { class: 'ttc-head' }, h('h2', {}, $t('Instellingen')), h('p', { class: 'ttc-muted' }, $t('Club werkt zelfstandig: alle gegevens staan alleen in Nextcloud.'))) : h('div', { class: 'ttc-row ttc-between ttc-head' },
				h('div', {}, h('h2', {}, $t('Koppeling met de Tafeltennis App')), h('p', { class: 'ttc-muted' }, $t('Elke 5 minuten worden de gegevens in Nextcloud en in de app gelijkgezet.'))),
				a.connected && btn($t('Nu synchroniseren'), () => redraw(api('POST', 'admin/sync')), 'primary')),
			!a.alone && h('section', { class: 'ttc-card' }, h('h3', {}, $t('Verbinding')),
				a.connected
					? [h('div', { class: 'ttc-row ttc-between' }, h('p', {}, h('span', { class: 'ttc-tag ok' }, $t('Verbonden')), ' ', h('strong', {}, a.club), h('span', { class: 'ttc-muted' }, $t(' via ') + a.url)), btn($t('Verbreken'), () => redraw(api('POST', 'admin/disconnect')))),
						h('details', { style: 'margin-top:12px' }, h('summary', {}, $t('Sleutel vervangen')), h('div', { style: 'margin-top:10px' }, form))]
					: form),
			a.connected && h('section', { class: 'ttc-card' }, h('h3', {}, $t('Verder zonder de Tafeltennis App')),
				h('p', { style: 'margin-bottom:12px' }, $t('Club kan ook zelfstandig werken. Alles staat dan alleen nog in Nextcloud, ook wat de app nu nog vanzelf doet, zoals een betaald lidgeld boeken.')), btn($t('Nakijken of alles klaar is'), async () => goAlone(redraw))),
			...(a.issues.length ? [h('section', { class: 'ttc-card' }, h('h3', {}, $t`Aandacht nodig (${a.issues.length})`), a.issues.map((i) => issueCard(i, partOf(i.part)?.fields.find((f) => f.name === i.field), refresh)))] : []),
			partOf('ic_team')?.enabled && vttl(),
			...a.parts.filter((p) => !p.parent).map(part),
			h('section', { class: 'ttc-card' }, h('h3', {}, $t('Logboek')), a.log.length
				? h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, $t('Wanneer')), h('th', {}, $t('Wie')), h('th', { class: 'opt' }, $t('Waar')), h('th', {}, $t('Wat')))), h('tbody', {}, a.log.map(logRow))))
				: h('p', { class: 'ttc-muted' }, $t('Nog niets.')))].filter(Boolean))
	}
	const goAlone = async (redraw) => {
		const c = await api('POST', 'admin/alone', {})
		if (!c.ready) return ask($t('Nog niet klaar'), h('ul', { class: 'ttc-list' }, c.why.map((x) => h('li', {}, x))), [])
		const sure = h('input', { type: 'checkbox' })
		ask($t('Verder zonder de Tafeltennis App?'), [h('p', {}, $t('Alles staat gelijk. Als je doorgaat:')), h('ul', { class: 'ttc-list' }, h('li', {}, $t('Club stuurt niets meer naar de app en haalt er niets meer op.')), h('li', {}, $t('In de app wordt niets gewist, maar wat daar staat, veroudert.')),
			h('li', {}, $t('Trainingen, aanwezigheden en beoordelingen die in de app staan, komen niet mee. In Club begin je daarvoor opnieuw.')), h('li', {}, $t('Klassementen volgen de federatie dan via Competitie, met het clubnummer. Namen van leden wijzig je zelf.'))),
			c.off.length > 0 && h('p', { class: 'ttc-note', style: 'margin:0' }, $t`Deze onderdelen staan uit. Wat erin zit, komt niet mee: ${c.off.join(', ')}. Wil je dat toch? Zet ze eerst aan.`),
			h('p', {}, $t('Je kunt daarna niet meer terug naar de koppeling. Neem dus eerst een back-up van Nextcloud, met de databank.')), h('label', { class: 'inline' }, sure, $t('Ik heb een back-up'))],
		[[$t('Verder zonder de app'), async () => { if (!sure.checked) throw new Error($t('Neem eerst een back-up en vink dat aan.')); await redraw(api('POST', 'admin/alone', { sure: true })); say($t('Club werkt nu zelfstandig.')) }, 'primary']])
	}

	// --- the entrance for members and parents: who has a code, who is in ---
	const drawDoor = (d) => {
		if (page() !== 'toegang') return
		const put = (promise) => promise.then(drawDoor)
		const nameOf = (x) => x.names.map((n) => $tx(n)).join(', '), state = (x) => x.devices ? 'in' : x.code_until ? 'code' : 'none'
		const text = (c) => $t`Dag,\n\nJe kunt nu je gegevens bij ${d.club || $t('de club')} bekijken op je gsm of computer.\n\n1. Open ${d.url}#code=${c.code}\n2. Tik op Aanmelden. Je code is ${c.code}.\n\nDe code werkt 14 dagen, op hoogstens drie toestellen. Geef ze niet door.`
		const give = async (who) => {
			const got = await api('POST', 'door/codes', { who })
			drawDoor(got)
			const one = got.codes.length === 1 && got.codes[0]
			const copy = (t) => async () => { try { await navigator.clipboard.writeText(t) } catch { throw new Error($t('Kopiëren lukt niet in deze browser. Selecteer de tekst zelf.')) } say($t('Gekopieerd.')) }
			const shut = async (f) => { await f(); return false } // the window stays open: the codes are shown only once
			ask(one ? $t`Code voor ${nameOf(one)}` : $t`${got.codes.length} codes`, one
				? [h('p', { class: 'ttc-code' }, one.code), h('p', {}, one.mail ? $t`Stuur dit naar ${one.mail}.` : $t('Bij dit lid staat geen e-mailadres. Geef de code zelf af.')), h('textarea', { rows: 9, readonly: true, value: text(one) })]
				: [h('p', {}, $t('Bewaar deze lijst nu: de codes zijn hierna niet meer te zien. Wis het bestand als iedereen een code heeft.')), h('div', { class: 'ttc-scroll', style: 'max-height:45vh;overflow:auto' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, $t('Voor')), h('th', {}, $t('Code')))), h('tbody', {}, got.codes.map((c) => h('tr', {}, h('td', {}, nameOf(c), h('span', { class: 'ttc-under ttc-muted ttc-small' }, c.mail || $t('geen e-mailadres'))), h('td', {}, h('b', {}, c.code)))))))],
			one ? [[$t('Tekst kopiëren'), () => shut(copy(text(one))), 'primary'], one.mail && [$t('E-mail openen'), () => shut(async () => { location.href = `mailto:${encodeURIComponent(one.mail)}?subject=${encodeURIComponent($t('Je code voor ') + (d.club || $t('de club')))}&body=${encodeURIComponent(text(one))}` })]]
				: [[$t('Lijst voor Excel'), () => shut(async () => download('codes.csv', [[$t('Voor'), $t('E-mailadres'), $t('Code'), $t('Link')], ...got.codes.map((c) => [nameOf(c), c.mail || '', c.code, `${d.url}#code=${c.code}`])])), 'primary']])
		}
		const none = d.people.filter((x) => state(x) === 'none')
		const settings = () => {
			const open = h('input', { type: 'checkbox', checked: d.open }), mail = h('input', { type: 'checkbox', checked: d.mails })
			ask($t('Toegang instellen'), [h('label', { class: 'inline' }, open, $t('Leden en ouders kunnen zich aanmelden')), h('label', { class: 'inline' }, mail, $t('Ze kunnen zelf een code per e-mail vragen')), h('p', { class: 'ttc-muted ttc-small' }, $t('Dat laatste werkt pas als Nextcloud e-mails kan versturen. Zonder maak je hier de codes.'))],
				[[$t('Bewaren'), async () => { await put(api('POST', 'admin/door', { open: open.checked, mail: mail.checked })) }, 'primary']])
		}
		const list = h('div')
		const fill = () => {
			const q = search.toLowerCase(), found = d.people.filter((x) => !q || (nameOf(x) + ' ' + (x.mail || '')).toLowerCase().includes(q)).sort(by((x) => x.names.join(', ').replace(/^ouder van /, '')))
			list.replaceChildren(h('div', { class: 'ttc-scroll' }, h('table', { class: 'ttc-stack' }, h('thead', {}, h('tr', {}, h('th', {}, $t('Wie')), h('th', {}, $t('Toegang')), h('th', {}, ''))),
				h('tbody', {}, found.length ? found.map((x) => h('tr', {}, h('td', {}, h('b', {}, nameOf(x)), h('span', { class: 'ttc-under ttc-muted ttc-small' }, x.mail || $t('geen e-mailadres'))),
					h('td', {}, x.devices ? h('span', { class: 'ttc-tag ok' }, x.devices === 1 ? $t('1 toestel') : $t`${x.devices} toestellen`) : x.code_until ? h('span', { class: 'ttc-tag wait' }, $t('Code gegeven')) : h('span', { class: 'ttc-tag' }, $t('Nog niet')), h('span', { class: 'ttc-under ttc-muted ttc-small' }, x.devices ? $t`laatst op ${show({ type: 'date' }, new Date(x.seen_at).toISOString().slice(0, 10))}` : x.code_until ? $t`tot ${show({ type: 'date' }, new Date(x.code_until).toISOString().slice(0, 10))}` : '')),
					h('td', {}, h('div', { class: 'ttc-row' }, d.open && btn(state(x) === 'none' ? $t('Code maken') : $t('Nieuwe code'), async () => give([x.who])), state(x) !== 'none' && btn($t('Intrekken'), async () => ask($t('Toegang intrekken?'), h('p', {}, $t`${nameOf(x)}: alle toestellen worden afgemeld en de code werkt niet meer.`), [[$t('Intrekken'), async () => put(api('POST', 'door/close', { who: x.who })), 'error']])))))) : h('tr', {}, h('td', { colspan: 3, class: 'ttc-muted' }, $t('Niemand gevonden.')))))))
		}
		fill()
		const count = d.people.filter((x) => x.devices).length
		main.replaceChildren(...[
			h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, $t('Toegang leden')), h('p', {}, $t`${count} van ${d.people.length} aangemeld`)),
				h('div', { class: 'ttc-row' }, d.admin && btn(d.open ? $t('Instellingen') : $t('Toegang openen'), async () => settings(), d.open ? '' : 'primary'), d.open && none.length > 0 && btn($t`Codes voor wie er geen heeft (${none.length})`, async () => ask($t('Codes maken?'), h('p', {}, $t`Je maakt ${none.length} codes. Er wordt niets verstuurd: je krijgt een lijst om zelf door te geven.`), [[$t('Maken'), async () => { await give(none.map((x) => x.who)) }, 'primary']]), 'primary'))),
			h('section', { class: 'ttc-card' }, d.open ? h('p', {}, $t('Leden en ouders openen '), h('a', { href: d.url, target: '_blank', rel: 'noopener noreferrer' }, d.url.replace(/^https?:\/\//, '')), $t(' en melden zich aan met hun code. Een account van Nextcloud is niet nodig.')) : h('p', {}, $t('De toegang voor leden en ouders staat uit. Een beheerder van Nextcloud kan ze openen.')),
				h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:8px' }, $t('Een lid ziet de eigen kaart, een ouder die van de kinderen: contactgegevens, lidgeld, toestemmingen, en ook de agenda. Een ander e-mailadres op de kaart geeft ook iemand anders toegang.'))),
			h('div', { class: 'ttc-row ttc-find' }, h('input', { type: 'search', class: 'ttc-search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken'), value: search, oninput: (e) => { search = e.target.value; fill() } })),
			h('div', { class: 'ttc-sheet' }, list)])
	}

	// --- the start page: what is going on, what is still to do, and what comes soon ---
	const drawStart = (got) => {
		const user = (OC.getCurrentUser?.()?.displayName || '').trim().split(/\s+/)[0]
		const part = (name) => got?.[name]
		const kids = (name, kid) => part(name)?.children[kid]?.records || []
		const now = today(), many = (n, one, more) => `${n} ${n === 1 ? one : more}`
		const facts = [], todo = [], soon = []
		const members = part('player'), money = part('fin_category')
		if (members) {
			const active = members.records.filter((r) => r.data.active)
			facts.push(['player', $t('Actieve leden'), String(active.length), $t`${active.filter((r) => age(r) !== null && age(r) < 18).length} jonger dan 18`])
			const open = active.flatMap((r) => feesNow(members, r)).filter((f) => f.data.state === 'open')
			if (members.children.member_fee) facts.push(['player/lidgelden', $t('Lidgeld nog te betalen'), euro(open.reduce((t, f) => t + Math.max(0, f.data.amount_cents - (f.data.paid_cents || 0)), 0)), open.length ? many(open.length, $t('lid'), $t('leden')) : $t('alles is betaald')])
		}
		if (money?.children.fin_entry) {
			const own = accountsOf(money), cash = own.find((x) => x.id === 'cash')
			if (own.length > 2) facts.push(['fin_category', $t('Op alle rekeningen'), euro(own.reduce((t, x) => t + x.at(), 0)), $t`${euro(own[0].at())} op ${own[0].name}`])
			else facts.push(['fin_category', $t('Op de bank'), euro(own[0].at()), $t`${euro(cash?.at() || 0)} in kas`])
			const lines = kids('fin_category', 'bank_line').filter((l) => l.data.status === 'open').length, claims = [...kids('fin_category', 'expense_claim'), ...kids('fin_category', 'expense_note')].filter((c) => ['submitted', 'approved'].includes(c.data.status)).length
			if (lines) todo.push(['fin_category', many(lines, $t('bankverrichting te boeken'), $t('bankverrichtingen te boeken'))])
			if (claims) todo.push(['fin_category', many(claims, $t('onkostennota te betalen'), $t('onkostennota’s te betalen'))])
		}
		const fresh = (part('applicant')?.records || []).filter((r) => r.data.status === 'new')
		if (fresh.length) todo.push(['applicant', many(fresh.length, $t('nieuwe aanmelding'), $t('nieuwe aanmeldingen')), fresh.slice(0, 3).map((r) => `${r.data.first_name} ${r.data.last_name}`).join(', ')])
		const actions = (part('board_action')?.records || []).filter((r) => r.data.status !== 'done').sort(VIEWS.board_action.sort)
		for (const r of actions.slice(0, 5)) todo.push(['board_action', r.data.title, [r.data.owner, r.data.due_date && $t` tegen ${show({ type: 'date' }, r.data.due_date)}`.trim()].filter(Boolean).join(', '), r.data.due_date && r.data.due_date < now && $t('Te laat')])
		if (actions.length > 5) todo.push(['board_action', many(actions.length - 5, $t('andere actie'), $t('andere acties'))])
		for (const p of start.parts) if (part(p.part)?.issues.length) todo.unshift([p.part, $t`${p.label}: ${many(part(p.part).issues.length, $t('punt'), $t('punten'))} met aandacht nodig`])
		for (const r of part('board_meeting')?.records || []) if (r.data.meeting_date >= now) soon.push([r.data.meeting_date, 'board_meeting/' + r.id, r.data.title, [r.data.start_time, r.data.location].filter(Boolean).join(', ')])
		for (const r of part('volunteer_event')?.records || []) if (!r.data.template && (r.data.ends_on ?? r.data.starts_on) >= now) {
			const c = helpers(part('volunteer_event'), r)
			soon.push([r.data.starts_on, 'volunteer_event/' + r.id, r.data.title, c.needed ? $t`${c.filled} van ${c.needed} helpers` : $t('Evenement')])
		}
		for (const r of part('club_activity')?.records || []) {
			let d = r.data.starts_on
			if (r.data.every_weeks && d < now) { const step = r.data.every_weeks * 7 * 864e5, from = Date.parse(d + 'T00:00:00Z'); d = new Date(from + Math.ceil((Date.parse(now + 'T00:00:00Z') - from) / step) * step).toISOString().slice(0, 10) }
			if ((d >= now || (!r.data.every_weeks && r.data.ends_on >= now)) && !(r.data.every_weeks && r.data.ends_on && d > r.data.ends_on)) soon.push([d, 'club_activity', r.data.title, [[r.data.start_time, r.data.end_time].filter(Boolean).join('–'), r.data.location].filter(Boolean).join(', ')])
		}
		const week = new Date(Date.parse(now + 'T00:00:00Z') + 7 * 864e5).toISOString().slice(0, 10)
		for (const t of kids('training_group', 'training')) if (t.data.date >= now && t.data.date <= week && !t.data.cancelled) soon.push([t.data.date, `training_group/t-${t.id}`, $t`Training ${part('training_group').records.find((g) => g.id === t.data.group)?.data.name || ''}`, [[t.data.start_time, t.data.end_time].filter(Boolean).join('–'), t.data.location].filter(Boolean).join(', '), 'training_group'])
		for (const m of kids('ic_team', 'ic_match')) if (m.data.date >= now && m.data.date <= week) soon.push([m.data.date, `ic_team/m-${m.id}`, `${m.data.home_team} – ${m.data.away_team}`, m.data.start_time, 'ic_team'])
		const ago = new Date(Date.parse(now + 'T00:00:00Z') - 7 * 864e5).toISOString().slice(0, 10), noted = new Set(kids('training_group', 'training_presence').filter((r) => r.data.status).map((r) => r.data.training))
		const may = (name) => start.parts.find((p) => p.part === name)?.level === 'write', dm = (d) => show({ type: 'date' }, d)
		if (may('training_group')) for (const t of kids('training_group', 'training')) if (t.data.date < now && t.data.date >= ago && !t.data.cancelled && !noted.has(t.id)) todo.push(['training_group/t-' + t.id, $t('Aanwezigheden invullen'), $t`Training ${part('training_group').records.find((g) => g.id === t.data.group)?.data.name || ''}, ${dm(t.data.date)}`, null, 'training_group'])
		if (may('ic_team')) for (const m of kids('ic_team', 'ic_match')) if (m.data.date >= now && m.data.date <= week && !m.data.published) todo.push(['ic_team/m-' + m.id, $t('Ploeg opstellen'), `${m.data.home_team} – ${m.data.away_team}, ${dm(m.data.date)}`, null, 'ic_team'])
		soon.sort((a, b) => a[0].localeCompare(b[0]))
		const nowMonth = Number(now.slice(5, 7)), duty = (part('board_calendar_item')?.records || []).filter((r) => [nowMonth, nowMonth % 12 + 1].includes(Number(r.data.month))).sort((a, b) => (Number(a.data.month) - nowMonth + 12) % 12 - (Number(b.data.month) - nowMonth + 12) % 12)
		const day = (d, o) => new Intl.DateTimeFormat($loc, { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
		const shows = (...names) => names.some((n) => start.parts.some((p) => p.part === n))
		main.replaceChildren(
			h('section', { class: 'ttc-band ttc-hello' }, h('div', {}, h('h2', {}, user ? $t`Dag ${user}` : $t('Welkom')), h('p', {}, day(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))),
				facts.length > 0 && h('div', { class: 'ttc-figures' }, facts.map(([to, label, big, small]) => h('a', { href: '#' + to }, h('span', {}, label), h('strong', {}, big), h('span', {}, small))))),
			got ? h('div', { class: 'ttc-cols even' },
				(shows('fin_category', 'board_action', 'applicant') || may('training_group') || may('ic_team')) && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, $t('Te doen')), may('applicant') && part('applicant')?.form.open && btn($t('Nieuw lid uitnodigen'), async () => join.invite(part('applicant')))), todo.length ? h('ul', { class: 'ttc-todo' }, todo.map(([to, text, small, late, pic]) => h('li', {}, h('a', { href: '#' + to }, icon(pic || to), h('span', {}, h('strong', {}, text), small && h('span', { class: 'ttc-muted ttc-small' }, small)), late && h('span', { class: 'ttc-tag bad' }, late))))) : h('p', { class: 'ttc-muted' }, $t('Alles is bijgewerkt.'))),
				shows('board_meeting', 'volunteer_event', 'club_activity', 'board_calendar_item', 'training_group', 'ic_team') && h('section', { class: 'ttc-card' }, h('h3', {}, $t('Binnenkort')), soon.length ? h('ul', { class: 'ttc-todo' }, soon.slice(0, 6).map(([d, to, text, small]) => h('li', {}, h('a', { href: '#' + to }, h('time', { datetime: d }, h('b', {}, day(d, { day: 'numeric' })), day(d, { month: 'short' }).replace('.', ''), d.slice(0, 4) !== now.slice(0, 4) && ' ' + d.slice(0, 4)), h('span', {}, h('strong', {}, text), small && h('span', { class: 'ttc-muted ttc-small' }, small)))))) : h('p', { class: 'ttc-muted' }, $t('Er staat niets gepland.')),
					duty.length > 0 && [h('h4', {}, $t('Op de jaarkalender')), h('ul', { class: 'ttc-todo slim' }, duty.map((r) => h('li', {}, h('a', { href: '#board_calendar_item' }, h('span', {}, r.data.title), h('span', { class: 'ttc-muted ttc-small' }, [MONTHS[r.data.month - 1], r.data.owner].filter(Boolean).join(', '))))))]))
				: h('p', { class: 'ttc-muted' }, $t('Laden…')), ...(got ? [mine()].filter(Boolean) : []))
	}
	// --- widgets: the same ones as on the dashboard of Nextcloud, see Tiles.php ---
	const STAR = 'M12 3.5l2.6 5.4 5.900.8-4.300 4.100 1.050 5.900L12 16.900l-5.250 2.800 1.050-5.900L3.500 9.700l5.900-.8z'
	const favourite = async (id, on) => { start.tiles = await api('POST', 'tiles/' + id, { on }) }
	/** A card for each of these, filled as soon as the data are there. */
	const tiles = (list, changed) => {
		const box = h('div', { class: 'ttc-tiles' }), at = {}
		for (const t of list) {
			const star = () => {
				const b = h('button', { type: 'button', class: 'ttc-star', 'aria-pressed': String(t.on), 'aria-label': t.on ? $t`${$tx(t.title)} van je startpagina halen` : $t`${$tx(t.title)} op je startpagina zetten`, title: t.on ? $t('Staat op je startpagina') : $t('Op je startpagina zetten') }), svg = icon('overzicht')
				svg.firstChild.setAttribute('d', STAR)
				b.append(svg)
				b.addEventListener('click', run(b, async () => { await favourite(t.id, !t.on); Object.assign(t, start.tiles.find((x) => x.id === t.id)); changed ? changed() : b.replaceWith(star()) }))
				return b
			}
			at[t.id] = h('div', { class: 'ttcw' }, h('p', { class: 'ttcw-small' }, $t('Laden…')))
			box.append(h('section', { class: 'ttc-card', 'aria-label': $tx(t.title) }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, h('a', { href: '#' + t.to }, $tx(t.title))), star()), at[t.id]))
		}
		if (list.length) window.ttcTiles.get(list.map((t) => t.id)).then((got) => { for (const t of list) at[t.id].replaceChildren(...window.ttcTiles.body(got[t.id], t.to)) }).catch((e) => { for (const el of Object.values(at)) el.replaceChildren(h('p', { class: 'ttcw-small' }, e.message)) })
		return box
	}
	const sight = (group) => main.replaceChildren(
		h('div', { class: 'ttc-head' }, h('h2', {}, GROUPS[SIGHT.indexOf(group)][0]), h('p', { class: 'ttc-muted' }, $t('Met de ster zet je een widget op je startpagina: hier in Club en op het dashboard van Nextcloud.'))),
		tiles(start.tiles.filter((t) => t.group === group)))
	/** The favourites on the start page, and the list to choose them from. */
	const mine = () => {
		const chosen = () => start.tiles.filter((t) => t.on).sort((a, b) => a.at - b.at) // in the order of the dashboard of Nextcloud
		const order = h('div', {})
		/** The chosen ones with arrows; the same order counts on the dashboard of Nextcloud. */
		const drawOrder = (focus) => {
			const on = chosen()
			const move = (n, by) => async () => {
				const ids = on.map((t) => t.id)
				ids.splice(n + by, 0, ...ids.splice(n, 1))
				start.tiles = await api('POST', 'tiles', { ids })
				fill()
				drawOrder([on[n].id, by])
			}
			const arrow = (n, by, sign, label) => { const b = h('button', { type: 'button', class: 'ttc-move', 'aria-label': label, 'data-move': on[n].id + by, disabled: !on[n + by] }, sign); b.addEventListener('click', run(b, move(n, by))); return b }
			order.replaceChildren(...(on.length > 1 ? [h('fieldset', { class: 'ttc-pick' }, h('legend', {}, $t('Volgorde')), h('ol', { class: 'ttc-order' }, on.map((t, n) => h('li', {}, arrow(n, -1, '↑', $t`${$tx(t.title)} naar boven`), arrow(n, 1, '↓', $t`${$tx(t.title)} naar onder`), h('span', {}, $tx(t.title))))))] : []))
			if (focus) [focus[0] + focus[1], focus[0] + -focus[1]].map((x) => order.querySelector(`[data-move="${x}"]`)).find((b) => b && !b.disabled)?.focus()
		}
		const box = h('div', {}), pick = () => (drawOrder(), ask)($t('Widgets kiezen'), [h('p', { class: 'ttc-muted' }, $t('Wat je aanzet, staat op je startpagina in Club en op het dashboard van Nextcloud.')), order,
			...SIGHT.map((g, n) => [GROUPS[n][0], start.tiles.filter((t) => t.group === g)]).filter(([, l]) => l.length).map(([name, l]) => h('fieldset', { class: 'ttc-pick' }, h('legend', {}, name), l.map((t) => {
				const c = h('input', { type: 'checkbox', role: 'switch', checked: t.on })
				c.addEventListener('change', async () => { c.disabled = true; try { await favourite(t.id, c.checked); fill(); drawOrder() } catch (e) { c.checked = !c.checked; say(e.message, true) } c.disabled = false })
				return h('label', {}, c, ' ', $tx(t.title))
			})))], [])
		const fill = () => {
			const on = chosen()
			box.replaceChildren(h('div', { class: 'ttc-row ttc-between ttc-tiles-head' }, h('h3', {}, $t('Mijn widgets')), btn($t('Widgets kiezen'), async () => pick())),
				on.length ? tiles(on, fill) : h('p', { class: 'ttc-muted' }, $t('Je hebt nog geen widgets gekozen. Ze tonen je in één oogopslag wat je belangrijk vindt.')))
		}
		fill()
		return start.tiles.length > 0 && box
	}
	const openStart = async () => {
		const old = seen('home')
		drawStart(old || null)
		const got = await fresh(old, api('GET', 'home'))
		if (got !== old) redrawn('start', () => drawStart(got))
	}

	/** Draws when something else came in, but never under someone's hands: then a little later, or not when they went on to another page. */
	const redrawn = (part, f, at = location.hash) => {
		if (location.hash !== at || page() !== part) return
		const el = main.contains(document.activeElement) ? document.activeElement : null
		if (document.querySelector('dialog[open], .ttc-more[open]') || ['SELECT', 'INPUT', 'TEXTAREA'].includes(el?.tagName)) return setTimeout(redrawn, 1000, part, f, at)
		f()
	}
	/** A thin line at the top as soon as something takes longer than a moment. */
	let waits = 0
	const busy = async (promise) => {
		const t = setTimeout(() => main.classList.add('ttc-busy'), 150)
		waits++
		try { return await promise } finally { clearTimeout(t); if (--waits === 0) main.classList.remove('ttc-busy') }
	}
	/** Without a connection what is on the screen stays there, with a word about it. */
	const fresh = (old, promise) => promise.catch((e) => { if (!old || e.status) throw e; say(e.message, true); return old })
	const openPart = async (here) => {
		const path = 'part/' + here, old = seen(path)
		if (old) drawPart(old)
		const got = await (old ? fresh(old, api('GET', path)) : busy(api('GET', path)))
		if (page() !== here) return
		if (!old) drawPart(got)
		else if (got !== old) redrawn(here, () => drawPart(known.get(path).json))
		return sync(here)
	}

	let shown = ''
	const route = async () => {
		drawNav()
		document.getElementById('app-content').scrollTo?.(0, 0)
		const here = page()
		if (here !== shown) { search = ''; all = false; chip = null; allEntries = false; events = null; bookYear = null; shown = here; reading = null }
		try {
			if (here === 'chat' && start.parts.some((p) => p.part === 'chat')) return await drawChat()
			if (here === 'koppeling' && start.admin) return drawAdmin(await busy(api('GET', 'admin')))
			if (here === 'personen' && start.admin) return people.draw(await busy(api('GET', 'people')))
			if (here === 'toegang' && hasDoor()) return drawDoor(await busy(api('GET', 'door')))
			if (here.startsWith('overzicht-') && sights().includes(here.slice(10))) return sight(here.slice(10))
			if (here === 'handtekening' && start.parts.length) return main.replaceChildren(...entry.own())
			if (here === 'cijfers' && start.parts.some((p) => p.part === 'player')) return main.replaceChildren(...join.report())
			if (start.parts.some((p) => p.part === here)) return await openPart(here)
			if (here === 'start' && hasStart()) return await openStart()
			if (start.parts.length) return location.replace('#' + (hasStart() ? 'start' : start.parts[0].part))
			if (start.admin) return go('koppeling')
			main.replaceChildren(h('h2', {}, $t('Club')), h('p', {}, $t('Je hebt nog geen toegang tot een onderdeel. Vraag het aan een beheerder van Nextcloud.')))
		} catch (e) { main.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)) }
	}
	window.addEventListener('hashchange', route)
	api('GET', 'start').then((s) => { start = s; oneApp(); return route() }).catch((e) => main.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
})()
