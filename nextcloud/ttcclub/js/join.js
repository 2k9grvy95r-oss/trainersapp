/* New members, helpers from outside, extracts from the criminal record, and the club in figures. See JoinParts.php and Report.php. */
window.ttcJoin = (k) => {
	'use strict'
	const { h, api, btn, say, ask, editor, child, table, show, by, today, go, copy, base, start, card, entry } = k
	const DATE = (d) => show({ type: 'date' }, d)
	const ageOn = (b, on = today()) => b ? Number(on.slice(0, 4)) - Number(b.slice(0, 4)) - (on.slice(5) < b.slice(5) ? 1 : 0) : null
	const may = (part) => start().parts.find((x) => x.part === part)?.level === 'write'
	const note = (...x) => h('p', { class: 'ttc-muted ttc-small' }, x)
	const facts = (list) => h('dl', { class: 'ttc-facts' }, list.filter((x) => x && x[1]).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', { class: 'ttc-text' }, b))))
	const full = (r) => `${r.data.first_name} ${r.data.last_name}`

	/** Sends a link with a text of our own: in the mail program, in WhatsApp, or copied. Nothing leaves from the server. to: who it is for, when that is known. */
	const phoneOf = (v) => { const t = v.replace(/\(0\)/g, '').replace(/[^\d+]/g, ''), n = t.startsWith('+') ? t.slice(1) : t.startsWith('00') ? t.slice(2) : t.startsWith('0') ? '32' + t.slice(1) : t; return n.replace(/\D/g, '') }
	const send = (title, url, subject, message, to = {}, warn) => {
		const text = h('textarea', { rows: 12, value: message }), mail = h('input', { type: 'email', autocomplete: 'off', value: to.email || '' }), phone = h('input', { type: 'tel', autocomplete: 'off', value: to.phone || '', placeholder: '0470 12 34 56' })
		const full = () => { if (!text.value.includes(url)) throw new Error('De link staat niet meer in de tekst. Zet hem er weer in: ' + url); return text.value }
		ask(title, [warn && h('p', { class: 'ttc-note', style: 'margin:0' }, warn), h('label', {}, 'Bericht', text), h('label', {}, 'E-mailadres', mail), h('label', {}, 'Gsm-nummer voor WhatsApp', phone),
			note('Je mailprogramma of WhatsApp opent met dit bericht erin. Je verstuurt het daar zelf. Zonder adres of nummer kies je daar naar wie.')], [
			['WhatsApp', async () => { const n = phoneOf(phone.value), t = full(); if (phone.value.trim() && n.length < 9) throw new Error('Kijk het gsm-nummer na.'); window.open(`https://wa.me/${n}?text=${encodeURIComponent(t)}`, '_blank', 'noopener'); return false }, 'primary'],
			['E-mail', async () => { const t = full(); if (!mail.checkValidity()) throw new Error('Kijk het e-mailadres na.'); location.href = `mailto:${encodeURIComponent(mail.value.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(t.replace(/\n/g, '\r\n'))}`; return false }, 'primary'],
			['Alleen de link kopiëren', async () => { await copy(url); return false }]])
	}
	const signed = (p) => p.form.club ? `\n\nGroeten\n${p.form.club}` : '\n\nGroeten'

	/** The link to become a member, also from the start page. p: the part with the applicants. */
	const invite = (p) => { const url = `${location.origin}${base}/lid-worden/${p.form.token}`; send('Link om lid te worden', url, `Lid worden${p.form.club ? ` bij ${p.form.club}` : ''}`, `Dag\n\nLeuk dat je bij ons wilt komen spelen! Via deze link meld je je aan:\n${url}${signed(p)}`, {}, !p.form.open && 'Aanmelden is nu gesloten. Open het eerst bij “Formulier”, anders kan niemand het invullen.') }

	// --- new members ---
	const STATUS = { new: ['Nieuw', 'wait'], trial: ['Komt proberen', 'ok'], wait: ['Wachtlijst', ''], member: ['Lid geworden', 'ok'], no: ['Gaat niet door', 'bad'] }
	const settings = (p, refresh) => {
		const f = p.form, open = h('input', { type: 'checkbox', checked: f.open }), intro = h('textarea', { rows: 4, maxlength: 2000, value: f.intro }), thanks = h('textarea', { rows: 3, maxlength: 2000, value: f.thanks })
		ask('Formulier om lid te worden', [h('label', { class: 'inline' }, open, 'Aanmelden is open'), h('label', {}, 'Uitleg bovenaan (mag leeg blijven)', intro), h('label', {}, 'Bericht na het aanmelden (mag leeg blijven)', thanks),
			note('Een proefles kan alleen bij groepen waar je onder “Trainingen” hebt ingevuld hoeveel mensen er tegelijk mogen komen proberen.')], [['Bewaren', async () => { await api('POST', 'join/form', { open: open.checked, intro: intro.value, thanks: thanks.value }); await refresh() }, 'primary']])
	}
	/** Makes the card of the member from what was filled in. Whoever is there already is only linked. */
	const make = async (r, refresh) => {
		const P = await api('GET', 'part/player'), d = r.data, same = (a, b) => String(a || '').localeCompare(String(b || ''), 'nl', { sensitivity: 'base' }) === 0
		const known = P.records.filter((x) => same(x.data.last_name, d.last_name) && same(x.data.first_name, d.first_name) && (!d.birth_date || !x.data.birth_date || x.data.birth_date === d.birth_date))
		const link = async (id) => { await api('POST', `join/${r.id}/member`, { player: id }) }
		if (known.length) {
			return ask(`${full(r)} staat al bij de leden`, h('p', {}, 'Er is al een lid met deze naam. Is dat dezelfde persoon, dan hoef je geen nieuwe fiche te maken.'), [...known.slice(0, 3).map((x) => [`Dit is ${full(x)}${x.data.birth_date ? `, geboren op ${DATE(x.data.birth_date)}` : ''}`, async () => { await link(x.id); go('player/' + x.id) }]), ['Toch een nieuw lid maken', async () => { setTimeout(() => fresh()) }]])
		}
		const fresh = () => {
			const minor = ageOn(d.birth_date) !== null && ageOn(d.birth_date) < 18, f = P.fields.find((x) => x.name === 'member_status'), kind = f && h('select', {}, h('option', { value: '' }, '–'), f.options.map(([v, t]) => h('option', { value: v, selected: v === d.kind }, t))), since = h('input', { type: 'date', value: today() })
			ask(`${full(r)} lid maken`, [h('p', {}, minor ? `Er komt een ledenfiche met ${d.parent_first || 'de ouder'} als contactpersoon.` : 'Er komt een ledenfiche met deze contactgegevens.'), h('div', { class: 'ttc-grid' }, kind && h('label', {}, f.label, kind), h('label', {}, 'Lid sinds', since)), note('Lidgeld aanrekenen doe je daarna bij Leden, zoals bij de andere leden.')], [['Lid maken', async () => {
				const { id } = await api('POST', 'part/player/record', { id: null, values: { last_name: d.last_name, first_name: d.first_name, birth_date: d.birth_date || '', active: true, ...(kind?.value ? { member_status: kind.value } : {}) } })
				await link(id)
				try {
					if (P.children.member_card) await api('POST', 'part/member_card/record', { id: null, values: { player: id, member_since: since.value, ...(minor ? { parents: [`${d.parent_first || ''} ${d.parent_last || ''}`.trim(), d.phone].filter(Boolean).join(', ') } : { mobile: d.phone || '', email: d.email || '' }), sex: d.sex || '', address: [d.street, d.house_number, d.box && `bus ${d.box}`].filter(Boolean).join(' '), postcode: d.postcode || '', city: d.city || '', email2: '' } })
					if (minor && P.children.guardian && d.parent_last && d.email) await api('POST', 'part/guardian/record', { id: null, values: { player: id, last_name: d.parent_last, first_name: d.parent_first, email: d.email, relationship: 'other', is_primary: true } })
				} catch (e) { say(`Het lid is gemaakt, maar niet alle contactgegevens zijn bewaard: ${e.message} Vul ze aan op de fiche.`, true) }
				go('player/' + id)
			}, 'primary']])
		}
		fresh()
	}
	const applicants = {
		add: 'Aanmelding toevoegen', open: 'page', sort: by((r) => ['new', 'trial', 'wait', 'member', 'no'].indexOf(r.data.status), (r) => r.data.since || ''), title: full,
		new: (p, refresh) => editor(p, null, refresh, { title: 'Nieuwe aanmelding', refs: { training: p.lessons } }),
		under: (p, r) => r.data.since && `Aangemeld op ${DATE(r.data.since)}`,
		columns: (p) => [['Naam', full], ['Leeftijd', (r) => ageOn(r.data.birth_date) === null ? '–' : String(ageOn(r.data.birth_date)), 'num'], ['Proefles', (r) => p.lessons.find((l) => l[0] === r.data.training)?.[1] || '–', 'opt'], ['Aangemeld', (r) => DATE(r.data.since), 'opt'], ['Stand', (r) => h('span', { class: 'ttc-tag ' + STATUS[r.data.status][1] }, STATUS[r.data.status][0])]],
		chips: () => ['new', 'trial', 'wait'].map((s) => [STATUS[s][0], (r) => r.data.status === s]),
		filter: ['Ook afgehandelde tonen', (r) => ['member', 'no'].includes(r.data.status)],
		note: 'Wie geen lid wordt, verdwijnt na een jaar. Wie lid is geworden, verdwijnt hier na drie maanden, want dan staat alles op de ledenfiche. De wachtlijst blijft.',
		tools: (p, refresh) => p.write && [p.form.token && btn('Link versturen', async () => invite(p)), btn(p.form.token ? (p.form.open ? 'Formulier' : 'Formulier (gesloten)') : 'Formulier openen', async () => settings(p, refresh))],
		page: (p, r, refresh) => {
			const d = r.data, set = (status) => async () => { await api('POST', 'part/applicant/record', { id: r.id, values: { status } }); await refresh() }, age = ageOn(d.birth_date), done = ['member', 'no'].includes(d.status)
			return [h('div', { class: 'ttc-row', style: 'margin-bottom:16px' }, h('span', { class: 'ttc-tag ' + STATUS[d.status][1] }, STATUS[d.status][0]), p.write && !done && [may('player') && btn('Lid maken', async () => make(r, refresh), 'primary'), d.status !== 'wait' && btn('Op de wachtlijst', set('wait')), btn('Gaat niet door', set('no'))], p.write && d.status === 'no' && btn('Weer openen', set('new')), d.member && start().parts.some((x) => x.part === 'player') && btn('Ledenfiche openen', async () => go('player/' + d.member))),
				card('Gegevens', null, facts([['Geboortedatum', d.birth_date && `${DATE(d.birth_date)} (${age} jaar)`], ['E-mailadres', d.email && h('a', { href: 'mailto:' + d.email }, d.email)], ['Telefoon', d.phone && h('a', { href: 'tel:' + d.phone.replace(/[^\d+]/g, '') }, d.phone)], ['Ouder of voogd', [d.parent_first, d.parent_last].filter(Boolean).join(' ')], ['Bericht', d.wish]])),
				card('Aansluiting bij de federatie', p.write && h('div', { class: 'ttc-row' }, !done && p.form.token && btn('Link om aan te vullen', async () => { const url = `${location.origin}${base}/lid-worden/${p.form.token}/verder/${r.id}`; send(`Persoonlijke link voor ${full(r)}`, url, 'Je aansluiting bij de club', `Dag ${age !== null && age < 18 && d.parent_first || d.first_name}\n\nVia deze link vul je de gegevens voor de aansluiting${age !== null && age < 18 ? ` van ${d.first_name}` : ''} aan en teken je op je gsm:\n${url}\n\nDe link is persoonlijk. Stuur hem niet door.${signed(p)}`, d) }), d.status !== 'no' && may('player') && btn('Formulier invullen', async () => entry.make(entry.fromApplicant(r), async (v) => { const keep = Object.fromEntries(Object.entries(v).filter(([n]) => p.fields.some((f) => f.name === n) && n !== 'phone' && n !== 'email')); if (Object.keys(keep).length) { await api('POST', 'part/applicant/record', { id: r.id, values: keep }); await refresh() } }, () => api('GET', `join/${r.id}/signs`)), 'primary')),
					facts([['Statuut', show(p.fields.find((f) => f.name === 'kind'), d.kind).replace('–', '')], ['Geslacht', show(p.fields.find((f) => f.name === 'sex'), d.sex).replace('–', '')], ['Adres', [[d.street, d.house_number, d.box && `bus ${d.box}`].filter(Boolean).join(' '), [d.postcode, d.city].filter(Boolean).join(' ')].filter(Boolean).join('\n')], ['Nationaliteit', d.nationality], ['In België sinds', d.be_since], ['Ander verbond', [d.other_federation, d.other_ranking].filter(Boolean).join(', ')], ['Tweede ouder', d.parent2_email], ['G-sporter', d.g_sport && 'Ja'], ['Getekend', d.signed_on && `Op ${DATE(d.signed_on)}${d.signed_parent ? ', ook door de ouder' : ''}`]]),
					!d.street && note('Wie eerst kwam proberen, vult dit later aan met de persoonlijke link. Je kunt het ook zelf invullen.')),
				(d.training || p.write) && card('Proefles', p.write && !done && btn(d.training ? 'Andere proefles' : 'Proefles kiezen', async () => {
					const s = h('select', {}, h('option', { value: '' }, 'Geen'), p.lessons.map(([id, t]) => h('option', { value: id }, t))); s.value = d.training || ''
					ask('Proefles', h('label', {}, 'Training', s), [['Bewaren', async () => { await api('POST', 'part/applicant/record', { id: r.id, values: { training: s.value, came: '', status: s.value ? 'trial' : d.status === 'trial' ? 'new' : d.status } }); await refresh() }, 'primary']])
				}), h('p', {}, d.training ? p.lessons.find((l) => l[0] === d.training)?.[1] || 'Deze training is er niet meer.' : 'Nog geen proefles gekozen.'), d.training && note(d.came ? (d.came === 'yes' ? 'Is komen proberen.' : 'Is niet gekomen.') : 'De trainer duidt bij de training aan of de persoon gekomen is.')),
				d.note && card('Nota', null, h('p', { class: 'ttc-text' }, d.note))]
		},
	}

	// --- extracts from the criminal record ---
	const YEARS = 3
	const ends = (r) => `${Number(r.data.issued_on.slice(0, 4)) + YEARS}${r.data.issued_on.slice(4)}`
	const clearance = {
		add: 'Uittreksel toevoegen', sort: by((r) => r.data.issued_on), title: (r) => r.data.name,
		list: (p, refresh, redraw, notes) => {
			const plain = (n) => n.toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''), have = new Set(p.records.map((r) => plain(r.data.name))), missing = (p.trainers || []).filter((n) => !have.has(plain(n)))
			const add = (name = '') => editor(p, null, refresh, { title: 'Nieuw uittreksel', start: { name, role: name ? 'Trainer' : '' } })
			const state = (r) => ends(r) <= today() ? ['Ouder dan 3 jaar', 'bad'] : ends(r) <= new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10) ? ['Bijna 3 jaar oud', 'wait'] : ['In orde', 'ok']
			return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, p.label), h('p', { class: 'ttc-muted' }, 'Wie met jongeren werkt en van wanneer het getoonde uittreksel is')), p.write && btn('Uittreksel toevoegen', async () => add(), 'primary')), ...notes,
				missing.length > 0 && card(`Nog niet getoond (${missing.length})`, null, h('ul', { class: 'ttc-present' }, missing.map((n) => h('li', {}, h('strong', {}, n), p.write && btn('Invullen', async () => add(n), ''))))),
				h('div', { class: 'ttc-sheet' }, table(p, p.records.slice().sort(by((r) => r.data.issued_on)), ['name', 'role', 'issued_on', ['Stand', (r) => { const [t, c] = state(r); return h('span', { class: 'ttc-tag ' + c }, t) }]], (r) => editor(p, r, refresh), 'Nog niets ingevuld.')),
				note(`Bewaar hier alleen van welke dag het uittreksel is, niet het document zelf. Club vraagt na ${YEARS} jaar een nieuw. De lijst “Nog niet getoond” zijn de actieve leden met “Trainer” op hun fiche.`)]
		},
	}

	// --- helpers from outside, on the page of an event ---
	const guests = (p, r, refresh) => {
		const set = child(p, 'guest_open'), G = child(p, 'guest_help')
		if (!start().alone || !set || !G || r.data.template) return null
		const now = set.records.find((x) => x.data.event === r.id), list = G.records.filter((x) => x.data.event === r.id).sort(by((x) => x.data.name))
		const task = (x) => { const s = p.children.volunteer_signup?.records.find((y) => y.id === x.data.signup), t = s && p.children.volunteer_task?.records.find((y) => y.id === s.data.task), b = s && p.children.volunteer_slot?.records.find((y) => y.id === s.data.slot); return t && b ? `${t.data.name}, ${DATE(b.data.day)} ${b.data.starts_at}` : 'Niet meer ingeschreven' }
		return card(list.length ? `Helpers van buiten de club (${list.length})` : 'Helpers van buiten de club', h('div', { class: 'ttc-row' }, now && btn('Link kopiëren', async () => copy(`${location.origin}${base}/helpen/${now.data.token}`)), set.write && btn(now ? 'Instellingen' : 'Inschrijven openen', async () => editor(set, now || null, refresh, { title: 'Helpers van buiten de club', ...(now ? {} : { set: { event: r.id } }) }), now ? '' : 'primary')),
			!now ? h('p', { class: 'ttc-muted' }, 'Laat ouders, vrienden en buren zelf een taak kiezen. Je krijgt een link om door te sturen. Zij zien alleen de taken waar nog helpers nodig zijn, geen namen.') : [h('p', { class: 'ttc-muted', style: 'margin-bottom:10px' }, now.data.open && (r.data.ends_on ?? r.data.starts_on) >= today() ? 'Inschrijven is open' : 'Gesloten'),
				table(G, list, [['Naam', (x) => x.data.name], ['Taak', task], ['Telefoon', (x) => x.data.phone || '–']], (x) => ask(x.data.name, [facts([['Taak', task(x)], ['Telefoon', x.data.phone && h('a', { href: 'tel:' + x.data.phone.replace(/[^\d+]/g, '') }, x.data.phone)], ['E-mailadres', x.data.email && h('a', { href: 'mailto:' + x.data.email }, x.data.email)]]), note('Weghalen doe je in het rooster hierboven. Deze contactgegevens verdwijnen drie maanden na het evenement.')], []), 'Nog niemand.')])
	}

	// --- the club in figures ---
	const later = (f) => { const box = h('div', {}, h('p', { class: 'ttc-muted' }, 'Laden…')); f().then((x) => box.replaceChildren(...[x].flat().filter(Boolean))).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message))); return box }
	const rows = (list, columns) => h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, columns.map((c, n) => h('th', { class: n ? 'num' : null }, c[0])))), h('tbody', {}, list.map((x) => h('tr', {}, columns.map((c, n) => h('td', { class: n ? 'num' : null }, c[1](x))))))))
	const reportYear = () => Number(location.hash.split('/')[1]) || Number(today().slice(0, 4)) - (today().slice(5) < '07-01' ? 1 : 0)
	const report = () => {
		const y = reportYear(), last = Number(today().slice(0, 4)) - (today().slice(5) < '07-01' ? 1 : 0), pick = h('select', { 'aria-label': 'Seizoen', onchange: () => go('cijfers/' + pick.value) }, Array.from({ length: 6 }, (_, n) => last - n).map((n) => h('option', { value: String(n) }, `${n}-${n + 1}`)))
		pick.value = String(y)
		return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, 'Cijfers van de club'), h('p', { class: 'ttc-muted' }, `Seizoen ${y}-${y + 1}, van 1 juli tot 30 juni`)), h('div', { class: 'ttc-row' }, pick, btn('Afdrukken of als PDF bewaren', async () => window.print()))), later(async () => {
			const d = await api('GET', 'report/' + y), m = d.members, count = (title, list) => card(title, null, rows(list, [['', (x) => x[0]], ['Leden', (x) => String(x[1])], ['Deel', (x) => m.count ? `${Math.round(100 * x[1] / m.count)}%` : '–']]))
			return [h('div', { class: 'ttc-cols even' }, card('Leden', null, facts([['Actieve leden vandaag', String(m.count)], ['Nieuw dit seizoen', String(m.new)], m.left !== null && ['Gestopt dit seizoen', String(m.left)]]), note('“Nieuw” telt de datum “Lid sinds” op de ledenfiche.')), count('Leeftijd vandaag', m.ages), count('Geslacht', m.sexes), count('Statuut', m.kinds)),
				d.groups && card('Trainingen', null, d.groups.length ? rows(d.groups, [['Groep', (g) => g.name], ['Spelers', (g) => String(g.members)], ['Trainingen', (g) => String(g.held)], ['Ingevuld', (g) => String(g.noted)], ['Gemiddeld aanwezig', (g) => g.average === null ? '–' : `${String(g.average).replace('.', ',')}${g.share === null ? '' : ` (${g.share}%)`}`]]) : note('Nog geen groepen.')),
				d.teams && card('Competitie', null, d.teams.length ? rows(d.teams, [['Ploeg', (t) => [`Ploeg ${t.name}`, h('span', { class: 'ttc-under ttc-muted ttc-small' }, t.division)]], ['Gewonnen', (t) => String(t.won)], ['Gelijk', (t) => String(t.draw)], ['Verloren', (t) => String(t.lost)], ['Plaats nu', (t) => t.place ? `${t.place[0]} van ${t.place[1]}` : '–']]) : note('Nog geen uitslagen in dit seizoen.')),
				d.events && card('Evenementen en helpers', null, d.events.length ? rows(d.events, [['Evenement', (e) => [e.title, h('span', { class: 'ttc-under ttc-muted ttc-small' }, DATE(e.day))]], ['Helpers', (e) => String(e.people)], ['Plaatsen ingevuld', (e) => e.needed ? `${e.filled} van ${e.needed}` : String(e.filled)]]) : note('Geen evenementen in dit seizoen.'))]
		})]
	}

	// --- the matches of one week ---
	const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => { const t = new Intl.DateTimeFormat('nl-BE', { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z')); return t[0].toUpperCase() + t.slice(1) }
	const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
	const week = (on) => later(async () => {
		const d = await api('GET', 'sport/week/' + on), played = d.matches.filter((m) => m.score), n = (r) => played.filter((m) => m.result === r).length, WORD = { 1: ['Gewonnen', 'ok'], 0: ['Gelijk', 'wait'], '-1': ['Verloren', 'bad'] }
		const wins = (m) => m.players.map((x) => `${x.name} ${x.won} van ${x.played}`).join(', ')
		const text = () => [`Uitslagen van ${day(d.from, { day: 'numeric', month: 'long' })} tot ${day(d.until, { day: 'numeric', month: 'long' })}`, '', ...d.matches.map((m) => `${m.home_team} – ${m.away_team}: ${m.score ? m.score.join('-') : `${day(m.day, { weekday: 'long' }).toLowerCase()} om ${m.time}`}${m.note ? ` ${m.note}` : ''}${m.players.length ? `\n  ${wins(m)}` : ''}`)].join('\n')
		return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, 'Uitslagen van de week'), h('p', { class: 'ttc-muted' }, `${day(d.from, { day: 'numeric', month: 'long' })} tot ${day(d.until, { day: 'numeric', month: 'long', year: 'numeric' })}`)),
			h('div', { class: 'ttc-row' }, btn('Vorige week', async () => go('ic_team/w-' + plus(d.from, -7))), btn('Volgende week', async () => go('ic_team/w-' + plus(d.from, 7))), d.matches.length > 0 && btn('Tekst kopiëren', async () => copy(text())), btn('Afdrukken', async () => window.print()))),
			played.length > 0 && h('p', { style: 'margin-bottom:12px' }, `${n(1)} gewonnen, ${n(0)} gelijk en ${n(-1)} verloren.`),
			d.matches.length ? h('div', { class: 'ttc-sheet' }, table({}, d.matches.map((m) => ({ data: {}, ...m })), [['Wedstrijd', (m) => [`${m.home_team} – ${m.away_team}`, h('span', { class: 'ttc-under ttc-muted ttc-small' }, `Ploeg ${m.team}, ${m.division}`)]], ['Wanneer', (m) => `${day(m.day, { weekday: 'short', day: 'numeric', month: 'short' })} ${m.time}`, 'opt'], ['Onze spelers', (m) => wins(m) || '–'], ['Uitslag', (m) => m.score ? h('span', { class: 'ttc-tag ' + WORD[m.result][1] }, h('span', { class: 'hidden-visually' }, WORD[m.result][0] + ' '), `${m.score.join('-')}${m.note ? ` ${m.note}` : ''}`) : '–']], (m) => go('ic_team/m-' + m.id), '')) : card('Geen wedstrijden', null, h('p', {}, 'In deze week zijn er geen wedstrijden.'))]
	})

	return { views: { applicant: applicants, clearance }, invite, send, guests, report, week }
}
