/* What the board does with what members hand in: expense notes, orders, calls to helpers, invitations and the certificate. */
window.ttcMore = (k) => {
	'use strict'
	const { h, api, btn, run, say, ask, editor, child, table, show, by, today, choose, euro, cents, copy, download, base, start, card, fieldOf } = k
	const order = window.ttcOrder(h)
	const DATE = (d) => show({ type: 'date' }, d)
	const open = (path) => window.open(base + '/api/' + path, '_blank', 'noopener')
	const go = async (path, body) => api('POST', 'more/' + path, body)
	const facts = (rows) => h('dl', { class: 'ttc-facts' }, rows.filter((r) => r && r[1]).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', { class: 'ttc-text' }, b))))
	const TAG = { submitted: 'wait', approved: 'wait', open: 'wait', paid: 'ok', rejected: 'bad', cancelled: 'bad' }
	const tag = (p, r) => h('span', { class: 'ttc-tag ' + TAG[r.data.status] }, show(fieldOf(p, 'status'), r.data.status))

	// --- expense notes of members ---
	const claimColumns = (p) => [[$t('Omschrijving'), (c) => [c.data.description, h('span', { class: 'ttc-under ttc-muted ttc-small' }, c.data.name)]], [$t('Datum'), (c) => DATE(c.data.day), 'opt'], [$t('Status'), (c) => tag(p, c)], [$t('Bedrag'), (c) => euro(c.data.amount_cents), 'num']]
	/** accounts: [[id, name]]; cats: categories of expenses [[id, name]] */
	const claim = (p, c, { accounts, cats, events, refresh }) => {
		const d = c.data, account = choose(accounts, 'bank'), cat = choose(cats), event = choose(events), day = h('input', { type: 'date', value: today(), max: today() }), answer = h('input', { maxlength: 300, value: d.answer || '' })
		const set = (status) => async () => { await go('claim/' + c.id, { status, values: { account: account.value, category: cat.value, event: event.value, day: day.value, answer: answer.value } }); await refresh() }
		ask(`${d.description}: ${euro(d.amount_cents)}`, [facts([[$t('Van'), d.name], [$t('Datum'), DATE(d.day)], [$t('Status'), tag(p, c)], [$t('Rekeningnummer'), d.iban?.replace(/(.{4})(?=.)/g, '$1 ')], d.paid_on && [$t('Betaald op'), DATE(d.paid_on)], d.answer && [$t('Bericht'), d.answer]]),
			h('div', { class: 'ttc-row' }, btn($t('Ticket openen'), async () => { open(`more/claim/${c.id}/file`) }), btn($t('Rekeningnummer kopiëren'), async () => copy(d.iban))),
			p.write && d.status !== 'paid' && [h('div', { class: 'ttc-grid' }, h('label', {}, $t('Betaald van'), account), h('label', {}, $t('Betaald op'), day), h('label', {}, $t('Categorie'), cat), events.length > 0 && h('label', {}, $t('Evenement'), event), h('label', { class: 'wide' }, $t('Bericht aan de indiener'), answer)),
				h('p', { class: 'ttc-muted ttc-small' }, $t('Betalen doe je zelf bij je bank. Met “Betaald” komt de uitgave in het dagboek. De indiener krijgt een melding.'))]],
		!p.write ? [] : d.status === 'paid' ? [[$t('Toch niet betaald'), set('approved')]] : [[$t('Betaald'), set('paid'), 'primary'], d.status !== 'approved' && [$t('Goedkeuren'), set('approved')], d.status !== 'rejected' && [$t('Weigeren'), set('rejected')],
			[$t('Wissen'), async () => { await api('POST', `part/expense_note/record/${c.id}/delete`); await refresh() }, 'error']])
	}
	/** Opens or closes handing in for members. */
	const claimSwitch = (box) => api('GET', 'more/claims').then(({ open: on }) => {
		const b = h('input', { type: 'checkbox', checked: on })
		b.addEventListener('change', run(b, async () => { try { await go('claims', { open: b.checked }); say(b.checked ? $t('Leden en ouders kunnen nu nota’s indienen in hun ledenpagina.') : $t('Leden kunnen geen nota’s meer indienen.')) } catch (e) { b.checked = !b.checked; throw e } }))
		box.replaceChildren(h('label', { class: 'inline' }, b, $t('Leden en ouders kunnen hier zelf nota’s indienen, met een foto van het ticket')))
	}).catch(() => box.remove())

	// --- orders for an event ---
	const lines = (o) => { try { return JSON.parse(o.data.lines) } catch { return [] } }
	const orders = (p, r, refresh, money) => {
		const set = child(p, 'order_open'), P = child(p, 'order_in')
		if (!set || !P) return null
		const now = set.records.find((x) => x.data.event === r.id), all = P.records.filter((x) => x.data.event === r.id), live = all.filter((x) => x.data.status !== 'cancelled'), shifts = (p.children.event_order_shift?.records || []).filter((x) => x.data.event === r.id).sort((a, b) => a.data.sort - b.data.sort)
		const shiftOf = (o) => shifts.find((s) => s.id === o.data.shift)?.data.label || ''
		const total = (l, f) => l.reduce((t, x) => t + f(x), 0), paid = live.filter((x) => x.data.status === 'paid')
		const settings = () => editor(set, now || null, refresh, { title: $t('Online bestellen'), ...(now ? {} : { set: { event: r.id } }), refs: money.cats.length ? { category: money.cats } : {} })
		const show1 = (o) => {
			const d = o.data, books = money.write && money.accounts.length > 0, account = choose(books ? money.accounts : [], 'cash'), cat = choose(money.cats, now?.data.category), day = h('input', { type: 'date', value: today(), max: today() })
			const put = (status) => async () => { await go('order/' + o.id, { status, values: { account: account.value, category: cat.value, day: day.value } }); await refresh() }
			ask($t`Bestelling van ${d.name}`, [facts([[$t('Bestelling'), lines(o).map((l) => `${l.n} × ${l.name}`).join('\n')], shiftOf(o) && [$t('Shift'), shiftOf(o)], [$t('Totaal'), euro(d.total_cents)], [$t('Status'), tag(P, o)], [$t('Mededeling'), d.reference], [$t('Telefoon'), d.phone], [$t('E-mailadres'), d.email], [$t('Opmerking'), d.note], d.paid_on && [$t('Betaald op'), DATE(d.paid_on)]]),
				P.write && d.status === 'open' && [books && h('div', { class: 'ttc-grid' }, h('label', {}, $t('Betaald op rekening'), account), h('label', {}, $t('Betaald op'), day), h('label', {}, $t('Categorie'), cat)), h('p', { class: 'ttc-muted ttc-small' }, books ? $t('De inkomst komt in het dagboek, bij dit evenement. Staat ze daar al? Kies dan “–” als rekening. Een overschrijving met de mededeling herkent Club zelf bij het inlezen van het afschrift.') : $t('Dit komt niet in het dagboek. Dat kan alleen wie aan de boekhouding mag.'))]],
			!P.write ? [] : d.status === 'open' ? [[$t('Betaald'), put('paid'), 'primary'], [$t('Annuleren'), put('cancelled'), 'error']] : [[d.status === 'paid' ? $t('Toch niet betaald') : $t('Weer openen'), put('open')], d.status === 'cancelled' && [$t('Wissen'), async () => { await api('POST', `part/order_in/record/${o.id}/delete`); await refresh() }, 'error']])
		}
		// How many of each dish, per shift: the list for the kitchen.
		const names = [...new Set(live.flatMap((o) => lines(o).map((l) => l.name)))], rows = shifts.length ? shifts.map((s) => [s.data.label, live.filter((o) => o.data.shift === s.id)]) : [[$t('Alle bestellingen'), live]]
		const many = (list, name) => total(list, (o) => total(lines(o).filter((l) => l.name === name), (l) => l.n))
		const link = async () => (await api('GET', 'more/orders/' + now.data.token))
		return card(live.length ? $t`Bestellingen (${live.length})` : $t('Bestellingen'), h('div', { class: 'ttc-row' },
			now && btn($t('Link kopiëren'), async () => copy((await link()).url)), now && P.write && btn($t('Bestelling toevoegen'), async () => { const { menu } = await link(); let shut; ask($t('Bestelling toevoegen'), order.form(menu, { text: $t('Toevoegen'), send: async (o) => { await go('orders/' + now.data.token, { order: o }); shut?.(); await refresh() } }), []); const d = document.querySelector('dialog[open]:last-of-type'); shut = () => d?.close() }),
			set.write && btn(now ? $t('Instellingen') : $t('Bestellen openen'), async () => settings(), now ? '' : 'primary')),
		!now ? h('p', { class: 'ttc-muted' }, $t('Vul eerst het menu in. Daarna open je het bestellen, en krijg je een link voor de website, affiche of Facebook. Leden zien het ook in hun ledenpagina.')) : [
			h('p', { class: 'ttc-muted', style: 'margin-bottom:10px' }, [now.data.open && (now.data.until ?? r.data.starts_on) >= today() ? $t`Open tot en met ${DATE(now.data.until ?? r.data.starts_on)}` : $t('Gesloten'), live.length > 0 && $t`${euro(total(live, (x) => x.data.total_cents))} besteld`, live.length > 0 && $t`${euro(total(live, (x) => x.data.total_cents) - total(paid, (x) => x.data.total_cents))} nog te betalen`].filter(Boolean).join(' · ')),
			live.length > 0 && [h('h4', {}, $t('Voor de keuken')), h('div', { class: 'ttc-scroll' }, h('table', { class: 'mo-kitchen' }, h('thead', {}, h('tr', {}, h('th', {}, $t('Shift')), names.map((n) => h('th', { class: 'num' }, n)))), h('tbody', {}, rows.map(([label, list]) => h('tr', {}, h('th', { scope: 'row' }, label), names.map((n) => h('td', { class: 'num' }, String(many(list, n)))))), rows.length > 1 && h('tr', { class: 'ttc-total' }, h('th', { scope: 'row' }, $t('Samen')), names.map((n) => h('td', { class: 'num' }, String(many(live, n)))))))),
				h('div', { class: 'ttc-row ttc-between', style: 'margin:14px 0 6px' }, h('h4', {}, $t('Lijst')), btn($t('Lijst voor Excel'), async () => download('bestellingen.csv', [[$t('Naam'), $t('Shift'), ...names, $t('Totaal'), $t('Status'), $t('Mededeling'), $t('Telefoon'), $t('E-mailadres'), $t('Opmerking')], ...live.slice().sort(by(shiftOf, (o) => o.data.name)).map((o) => [o.data.name, shiftOf(o), ...names.map((n) => String(many([o], n))), o.data.total_cents, show(fieldOf(P, 'status'), o.data.status), o.data.reference, o.data.phone || '', o.data.email || '', o.data.note || ''])])))],
			table(P, all.sort(by((o) => o.data.status === 'cancelled' ? 1 : 0, shiftOf, (o) => o.data.name)), [[$t('Naam'), (o) => [o.data.name, h('span', { class: 'ttc-under ttc-muted ttc-small' }, lines(o).map((l) => `${l.n} × ${l.name}`).join(', '))]], shifts.length > 0 && [$t('Shift'), shiftOf, 'opt'], [$t('Status'), (o) => tag(P, o)], [$t('Bedrag'), (o) => euro(o.data.total_cents), 'num']].filter(Boolean), show1, $t('Nog geen bestellingen.'))])
	}

	// --- asking for helpers ---
	const call = async (r, refresh) => {
		const got = await api('GET', 'more/call/' + r.id), s = h('select', {}, got.groups.map((g) => h('option', { value: g.id }, `${$tx(g.label)} (${g.people})`))), when = new Intl.DateTimeFormat($loc, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(got.day + 'T00:00:00Z'))
		if (!got.groups.length) throw new Error($t('Er is niemand meer om te vragen.'))
		const text = h('textarea', { rows: 5, maxlength: 500, value: $t`We zoeken nog helpers voor ${got.title} op ${when}. Kun je helpen? Laat het weten in je ledenpagina.` }), about = h('p', { class: 'ttc-muted ttc-small' }), group = () => got.groups.find((g) => g.id === s.value)
		const mails = btn($t('E-mailadressen kopiëren'), async () => copy(group().mails.join('; ')))
		const fill = () => { const g = group(); about.textContent = $t`${g.phones} van ${g.people} hebben meldingen aan op hun toestel. ${got.open ? $t('De anderen zien de oproep als ze hun ledenpagina openen.') : $t('De toegang voor leden staat nog niet open, dus nu ziet niemand dit.')} Je kunt de tekst ook zelf mailen of in een groep zetten.`; mails.hidden = !g.mails?.length }
		s.addEventListener('change', fill); fill()
		ask($t('Helpers oproepen'), [h('label', {}, $t('Aan wie?'), s), h('label', {}, $t('Bericht'), text), about, h('div', { class: 'ttc-row' }, btn($t('Tekst kopiëren'), async () => copy(text.value + '\n' + got.url)), mails)], [[$t('Versturen'), async () => { const { people } = await go('call/' + r.id, { to: s.value, text: text.value }); say($t`Verstuurd aan ${people} ${people === 1 ? $t('lid') : $t('leden')}.`); await refresh() }, 'primary']])
	}
	const calls = (p, r, refresh) => {
		const C = child(p, 'help_call'), A = child(p, 'help_reply')
		if (!C || !A || r.data.template) return null
		const sent = C.records.filter((x) => x.data.event === r.id).sort((a, b) => b.changed_at - a.changed_at), got = A.records.filter((x) => x.data.event === r.id), yes = got.filter((x) => x.data.reply === 'yes').sort(by((x) => x.data.name)), over = (r.data.ends_on ?? r.data.starts_on) < today()
		if (over && !sent.length) return null
		return card($t('Oproepen aan leden'), C.write && !over && btn($t('Helpers oproepen'), async () => call(r, refresh), sent.length ? '' : 'primary'), sent.length ? [h('p', { class: 'ttc-muted', style: 'margin-bottom:10px' }, sent.map((x) => `${DATE(x.data.day)}: ${x.data.to} (${x.data.people})`).join(' · ')),
			table(A, yes, [[$t('Wil helpen'), (x) => x.data.name], [$t('Bericht'), (x) => x.data.note || '–']], (x) => ask(x.data.name, h('p', {}, x.data.note || $t('Wil helpen.')), [A.write && [$t('Weghalen'), async () => { await api('POST', `part/help_reply/record/${x.id}/delete`); await refresh() }, 'error']]), $t('Nog niemand gaf zich op.')), got.length > yes.length && h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:8px' }, $t`Kunnen niet: ${got.filter((x) => x.data.reply === 'no').map((x) => x.data.name).join(', ')}`)]
			: h('p', { class: 'ttc-muted' }, $t('Vraag alle leden, een groep of een ploeg om te helpen. Ze antwoorden in hun ledenpagina.')))
	}

	// --- meetings ---
	const ics = (r) => {
		const d = r.data, t = (d.start_time || '20:00').replace(':', ''), date = d.meeting_date.replace(/-/g, ''), esc = (x) => String(x || '').replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n'), hour = String((Number(t.slice(0, 2)) + 2) % 24).padStart(2, '0'), late = Number(t.slice(0, 2)) > 21
		const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ttcclub//NL', 'BEGIN:VEVENT', `UID:${r.id}@ttcclub`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`, `DTSTART:${date}T${t}00`, `DTEND:${date}T${late ? '2359' : hour + t.slice(2)}00`, `SUMMARY:${esc(d.title)}`, `LOCATION:${esc(d.location)}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
		const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/calendar' })), download: 'vergadering.ics' }); document.body.append(a); a.click(); a.remove()
	}
	const invites = (p, r, refresh) => {
		const I = child(p, 'meeting_invite')
		if (!I) return null
		const all = I.records.filter((x) => x.data.meeting === r.id).sort(by((x) => x.data.name)), over = r.data.meeting_date < today(), box = h('div'), REPLY = { yes: 'ok', maybe: 'wait', no: 'bad' }
		const invite = async () => {
			const { people, me } = await api('GET', 'more/meeting'), had = new Set(all.map((x) => x.data.uid)), boxes = people.map((x) => [x, h('input', { type: 'checkbox', checked: !had.has(x.id) && x.id !== me })])
			ask($t('Uitnodigen'), [h('p', {}, $t('Ze krijgen een melding in Nextcloud, met de datum en de plaats, en antwoorden hier of ze komen. Wie de vergadering niet mag zien, staat niet in de lijst.')), h('div', { class: 'ttc-ticks' }, boxes.map(([x, b]) => h('label', { class: 'inline' }, b, x.name + (had.has(x.id) ? $t(' (al uitgenodigd)') : ''))))], [[$t('Uitnodigen'), async () => { const { people: n } = await go(`meeting/${r.id}/invite`, { who: boxes.filter(([, b]) => b.checked).map(([x]) => x.id) }); say($t`${n} ${n === 1 ? $t('persoon') : $t('personen')} uitgenodigd.`); await refresh() }, 'primary']])
		}
		if (!over && all.length) {
			const mine = all.find((x) => x.data.uid === window.OC?.getCurrentUser?.()?.uid)
			if (mine) {
				const note = h('input', { maxlength: 300, value: mine.data.note || '', placeholder: $t('Bericht (mag leeg blijven)'), 'aria-label': $t('Bericht') })
				box.append(h('div', { class: 'mo-me' }, h('strong', {}, $t('Kom je?')), h('div', { class: 'ttc-row' }, [['yes', $t('Ik kom')], ['maybe', $t('Misschien')], ['no', $t('Ik kom niet')]].map(([v, t]) => { const b = btn(t, async () => { await go(`meeting/${r.id}/reply`, { reply: v, note: note.value }); say($t('Doorgegeven.')); await refresh() }, mine.data.reply === v ? 'primary' : ''); b.setAttribute('aria-pressed', String(mine.data.reply === v)); return b })), note))
			}
		}
		const n = (v) => all.filter((x) => x.data.reply === v).length
		return card($t('Uitnodigingen'), h('div', { class: 'ttc-row' }, !over && btn($t('In mijn agenda'), async () => ics(r)), p.write && !over && btn($t('Uitnodigen'), invite, all.length ? '' : 'primary')), box,
			all.length ? [h('p', { class: 'ttc-muted', style: 'margin-bottom:8px' }, $t`${n('yes')} komen, ${n('maybe')} misschien, ${n('no')} niet, ${all.filter((x) => !x.data.reply).length} zonder antwoord`), h('ul', { class: 'ttc-present' }, all.map((x) => h('li', {}, h('span', {}, x.data.name, x.data.note && h('span', { class: 'ttc-under ttc-muted ttc-small' }, x.data.note)), h('span', { class: 'ttc-tag ' + (REPLY[x.data.reply] || '') }, x.data.reply ? show(fieldOf(I, 'reply'), x.data.reply) : $t('Geen antwoord')))))] : h('p', { class: 'ttc-muted' }, $t('Er is nog niemand uitgenodigd.')))
	}

	// --- certificate ---
	const picture = async (f) => {
		const url = URL.createObjectURL(f), img = new Image()
		try {
			await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error($t('Deze afbeelding kan niet gelezen worden.'))); img.src = url })
			const by1 = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * by1); c.height = Math.round(img.naturalHeight * by1)
			const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height)
			return c.toDataURL('image/jpeg', 0.9).split(',')[1]
		} finally { URL.revokeObjectURL(url) }
	}
	/** Signing with a finger or the mouse. */
	const pad = () => {
		const c = h('canvas', { width: 900, height: 300, class: 'mo-pad', 'aria-label': $t('Teken hier') }), x = c.getContext('2d')
		let on = false, used = false
		const wipe = () => { x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 300); used = false }
		const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * 900 / r.width, (e.clientY - r.top) * 300 / r.height] }
		wipe(); x.lineWidth = 5; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#07142f'
		c.addEventListener('pointerdown', (e) => { on = used = true; c.setPointerCapture(e.pointerId); x.beginPath(); x.moveTo(...at(e)) })
		c.addEventListener('pointermove', (e) => { if (on) { x.lineTo(...at(e)); x.stroke() } })
		c.addEventListener('pointerup', () => { on = false })
		return { el: c, wipe, get: () => used ? c.toDataURL('image/jpeg', 0.9).split(',')[1] : null }
	}
	const attest = async () => {
		const d = await api('GET', 'more/attest'), i = (n, max) => h('input', { maxlength: max, value: d[n] || '' }), f = { club: i('club', 120), number: i('number', 30), federation: i('federation', 120), signer: i('signer', 120), role: i('role', 80), place: i('place', 80) }, sign = pad(), sf = h('input', { type: 'file', accept: 'image/*' }), stamp = h('input', { type: 'file', accept: 'image/*' }), off = h('input', { type: 'checkbox' })
		if (!d.federation) f.federation.value = $t('Vlaamse Tafeltennisliga (VTTL)')
		ask($t('Attest voor het ziekenfonds'), [h('p', {}, $t('Vul dit één keer in. Daarna haalt elk lid zelf zijn attest op, zodra het lidgeld betaald is. Heeft een ziekenfonds een eigen formulier? Dan voegt het lid dit attest erbij.')),
			h('div', { class: 'ttc-grid' }, h('label', {}, $t('Naam van de club'), f.club), h('label', {}, $t('Clubnummer'), f.number), h('label', { class: 'wide' }, $t('Federatie'), f.federation), h('label', {}, $t('Wie tekent?'), f.signer), h('label', {}, $t('Functie'), f.role), h('label', {}, $t('Plaats'), f.place)),
			h('h4', {}, d.signature ? $t('Nieuwe handtekening (er is er al een)') : $t('Handtekening')), sign.el, h('div', { class: 'ttc-row' }, btn($t('Opnieuw tekenen'), async () => sign.wipe()), h('label', {}, $t('Of kies een afbeelding'), sf)), h('label', {}, d.stamp ? $t('Nieuwe stempel (er is er al een)') : $t('Stempel van de club (mag leeg blijven)'), stamp), d.stamp && h('label', { class: 'inline' }, off, $t('Stempel weghalen'))],
		[[$t('Bewaren'), async () => {
			const values = Object.fromEntries(Object.entries(f).map(([n, el]) => [n, el.value])), drawn = sf.files[0] ? await picture(sf.files[0]) : sign.get()
			if (drawn) values.signature = drawn
			if (stamp.files[0]) values.stamp = await picture(stamp.files[0]); else if (off.checked) values.stamp = ''
			const got = await go('attest', { values })
			say(got.ready ? $t('Bewaard. Leden met een betaald lidgeld kunnen hun attest ophalen.') : $t('Bewaard. Vul ook de club, de naam en de handtekening in, dan kunnen leden hun attest ophalen.'))
		}, 'primary']])
	}
	return { claim, claimColumns, claimSwitch, orders, calls, invites, attest, pad, picture, attestOf: (fee) => open('more/attest/' + fee) }
}
