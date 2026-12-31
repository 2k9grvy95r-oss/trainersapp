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
		const full = () => { if (!text.value.includes(url)) throw new Error($t('De link staat niet meer in de tekst. Zet hem er weer in: ') + url); return text.value }
		ask(title, [warn && h('p', { class: 'ttc-note', style: 'margin:0' }, warn), h('label', {}, $t('Bericht'), text), h('label', {}, $t('E-mailadres'), mail), h('label', {}, $t('Gsm-nummer voor WhatsApp'), phone),
			note($t('Je mailprogramma of WhatsApp opent met dit bericht erin. Je verstuurt het daar zelf. Zonder adres of nummer kies je daar naar wie.'))], [
			[$t('WhatsApp'), async () => { const n = phoneOf(phone.value), t = full(); if (phone.value.trim() && n.length < 9) throw new Error($t('Kijk het gsm-nummer na.')); window.open(`https://wa.me/${n}?text=${encodeURIComponent(t)}`, '_blank', 'noopener'); return false }, 'primary'],
			[$t('E-mail'), async () => { const t = full(); if (!mail.checkValidity()) throw new Error($t('Kijk het e-mailadres na.')); location.href = `mailto:${encodeURIComponent(mail.value.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(t.replace(/\n/g, '\r\n'))}`; return false }, 'primary'],
			[$t('Alleen de link kopiëren'), async () => { await copy(url); return false }]])
	}
	const signed = (p) => p.form.club ? $t`\n\nGroeten\n${p.form.club}` : $t('\n\nGroeten')

	/** The link to become a member, also from the start page. p: the part with the applicants. */
	const invite = (p) => { const url = `${location.origin}${base}/lid-worden/${p.form.token}`; send($t('Link om lid te worden'), url, $t`Lid worden${p.form.club ? $t` bij ${p.form.club}` : ''}`, $t`Dag\n\nLeuk dat je bij ons wilt komen spelen! Via deze link meld je je aan:\n${url}${signed(p)}`, {}, !p.form.open && $t('Aanmelden is nu gesloten. Open het eerst bij “Formulier”, anders kan niemand het invullen.')) }

	// --- new members ---
	const STATUS = { new: [$t('Nieuw'), 'wait'], trial: [$t('Komt proberen'), 'ok'], wait: [$t('Wachtlijst'), ''], member: [$t('Lid geworden'), 'ok'], no: [$t('Gaat niet door'), 'bad'] }
	const settings = (p, refresh) => {
		const f = p.form, open = h('input', { type: 'checkbox', checked: f.open }), intro = h('textarea', { rows: 4, maxlength: 2000, value: f.intro }), thanks = h('textarea', { rows: 3, maxlength: 2000, value: f.thanks })
		ask($t('Formulier om lid te worden'), [h('label', { class: 'inline' }, open, $t('Aanmelden is open')), h('label', {}, $t('Uitleg bovenaan (mag leeg blijven)'), intro), h('label', {}, $t('Bericht na het aanmelden (mag leeg blijven)'), thanks),
			note($t('Een proefles kan alleen bij groepen waar je onder “Trainingen” hebt ingevuld hoeveel mensen er tegelijk mogen komen proberen.'))], [[$t('Bewaren'), async () => { await api('POST', 'join/form', { open: open.checked, intro: intro.value, thanks: thanks.value }); await refresh() }, 'primary']])
	}
	/** Makes the card of the member from what was filled in. Whoever is there already is only linked. */
	const make = async (r, refresh) => {
		const P = await api('GET', 'part/player'), d = r.data, same = (a, b) => String(a || '').localeCompare(String(b || ''), 'nl', { sensitivity: 'base' }) === 0
		const known = P.records.filter((x) => same(x.data.last_name, d.last_name) && same(x.data.first_name, d.first_name) && (!d.birth_date || !x.data.birth_date || x.data.birth_date === d.birth_date))
		const link = async (id) => { await api('POST', `join/${r.id}/member`, { player: id }) }
		if (known.length) {
			return ask($t`${full(r)} staat al bij de leden`, h('p', {}, $t('Er is al een lid met deze naam. Is dat dezelfde persoon, dan hoef je geen nieuwe fiche te maken.')), [...known.slice(0, 3).map((x) => [$t`Dit is ${full(x)}${x.data.birth_date ? $t`, geboren op ${DATE(x.data.birth_date)}` : ''}`, async () => { await link(x.id); go('player/' + x.id) }]), [$t('Toch een nieuw lid maken'), async () => { setTimeout(() => fresh()) }]])
		}
		const fresh = () => {
			const minor = ageOn(d.birth_date) !== null && ageOn(d.birth_date) < 18, f = P.fields.find((x) => x.name === 'member_status'), kind = f && h('select', {}, h('option', { value: '' }, '–'), f.options.map(([v, t]) => h('option', { value: v, selected: v === d.kind }, t))), since = h('input', { type: 'date', value: today() })
			ask($t`${full(r)} lid maken`, [h('p', {}, minor ? $t`Er komt een ledenfiche met ${d.parent_first || $t('de ouder')} als contactpersoon.` : $t('Er komt een ledenfiche met deze contactgegevens.')), h('div', { class: 'ttc-grid' }, kind && h('label', {}, f.label, kind), h('label', {}, $t('Lid sinds'), since)), note($t('Lidgeld aanrekenen doe je daarna bij Leden, zoals bij de andere leden.'))], [[$t('Lid maken'), async () => {
				const { id } = await api('POST', 'part/player/record', { id: null, values: { last_name: d.last_name, first_name: d.first_name, birth_date: d.birth_date || '', active: true, ...(kind?.value ? { member_status: kind.value } : {}) } })
				await link(id)
				try {
					if (P.children.member_card) await api('POST', 'part/member_card/record', { id: null, values: { player: id, member_since: since.value, ...(minor ? { parents: [`${d.parent_first || ''} ${d.parent_last || ''}`.trim(), d.phone].filter(Boolean).join(', ') } : { mobile: d.phone || '', email: d.email || '' }), sex: d.sex || '', address: [d.street, d.house_number, d.box && $t`bus ${d.box}`].filter(Boolean).join(' '), postcode: d.postcode || '', city: d.city || '', email2: '' } })
					if (minor && P.children.guardian && d.parent_last && d.email) await api('POST', 'part/guardian/record', { id: null, values: { player: id, last_name: d.parent_last, first_name: d.parent_first, email: d.email, relationship: 'other', is_primary: true } })
				} catch (e) { say($t`Het lid is gemaakt, maar niet alle contactgegevens zijn bewaard: ${e.message} Vul ze aan op de fiche.`, true) }
				go('player/' + id)
			}, 'primary']])
		}
		fresh()
	}
	const applicants = {
		add: $t('Aanmelding toevoegen'), open: 'page', sort: by((r) => ['new', 'trial', 'wait', 'member', 'no'].indexOf(r.data.status), (r) => r.data.since || ''), title: full,
		new: (p, refresh) => editor(p, null, refresh, { title: $t('Nieuwe aanmelding'), refs: { training: p.lessons } }),
		under: (p, r) => r.data.since && $t`Aangemeld op ${DATE(r.data.since)}`,
		columns: (p) => [[$t('Naam'), full], [$t('Leeftijd'), (r) => ageOn(r.data.birth_date) === null ? '–' : String(ageOn(r.data.birth_date)), 'num'], [$t('Proefles'), (r) => p.lessons.find((l) => l[0] === r.data.training)?.[1] || '–', 'opt'], [$t('Aangemeld'), (r) => DATE(r.data.since), 'opt'], [$t('Stand'), (r) => h('span', { class: 'ttc-tag ' + STATUS[r.data.status][1] }, STATUS[r.data.status][0])]],
		chips: () => ['new', 'trial', 'wait'].map((s) => [STATUS[s][0], (r) => r.data.status === s]),
		filter: [$t('Ook afgehandelde tonen'), (r) => ['member', 'no'].includes(r.data.status)],
		note: $t('Wie geen lid wordt, verdwijnt na een jaar. Wie lid is geworden, verdwijnt hier na drie maanden, want dan staat alles op de ledenfiche. De wachtlijst blijft.'),
		tools: (p, refresh) => p.write && [p.form.token && btn($t('Link versturen'), async () => invite(p)), btn(p.form.token ? (p.form.open ? $t('Formulier') : $t('Formulier (gesloten)')) : $t('Formulier openen'), async () => settings(p, refresh))],
		page: (p, r, refresh) => {
			const d = r.data, set = (status) => async () => { await api('POST', 'part/applicant/record', { id: r.id, values: { status } }); await refresh() }, age = ageOn(d.birth_date), done = ['member', 'no'].includes(d.status)
			return [h('div', { class: 'ttc-row', style: 'margin-bottom:16px' }, h('span', { class: 'ttc-tag ' + STATUS[d.status][1] }, STATUS[d.status][0]), p.write && !done && [may('player') && btn($t('Lid maken'), async () => make(r, refresh), 'primary'), d.status !== 'wait' && btn($t('Op de wachtlijst'), set('wait')), btn($t('Gaat niet door'), set('no'))], p.write && d.status === 'no' && btn($t('Weer openen'), set('new')), d.member && start().parts.some((x) => x.part === 'player') && btn($t('Ledenfiche openen'), async () => go('player/' + d.member))),
				card($t('Gegevens'), null, facts([[$t('Geboortedatum'), d.birth_date && $t`${DATE(d.birth_date)} (${age} jaar)`], [$t('E-mailadres'), d.email && h('a', { href: 'mailto:' + d.email }, d.email)], [$t('Telefoon'), d.phone && h('a', { href: 'tel:' + d.phone.replace(/[^\d+]/g, '') }, d.phone)], [$t('Ouder of voogd'), [d.parent_first, d.parent_last].filter(Boolean).join(' ')], [$t('Bericht'), d.wish]])),
				card($t('Aansluiting bij de federatie'), p.write && h('div', { class: 'ttc-row' }, !done && p.form.token && btn($t('Link om aan te vullen'), async () => { const url = `${location.origin}${base}/lid-worden/${p.form.token}/verder/${r.id}`; send($t`Persoonlijke link voor ${full(r)}`, url, $t('Je aansluiting bij de club'), $t`Dag ${age !== null && age < 18 && d.parent_first || d.first_name}\n\nVia deze link vul je de gegevens voor de aansluiting${age !== null && age < 18 ? $t` van ${d.first_name}` : ''} aan en teken je op je gsm:\n${url}\n\nDe link is persoonlijk. Stuur hem niet door.${signed(p)}`, d) }), d.status !== 'no' && may('player') && btn($t('Formulier invullen'), async () => entry.make(entry.fromApplicant(r), async (v) => { const keep = Object.fromEntries(Object.entries(v).filter(([n]) => p.fields.some((f) => f.name === n) && n !== 'phone' && n !== 'email')); if (Object.keys(keep).length) { await api('POST', 'part/applicant/record', { id: r.id, values: keep }); await refresh() } }, () => api('GET', `join/${r.id}/signs`)), 'primary')),
					facts([[$t('Statuut'), show(p.fields.find((f) => f.name === 'kind'), d.kind).replace('–', '')], [$t('Geslacht'), show(p.fields.find((f) => f.name === 'sex'), d.sex).replace('–', '')], [$t('Adres'), [[d.street, d.house_number, d.box && $t`bus ${d.box}`].filter(Boolean).join(' '), [d.postcode, d.city].filter(Boolean).join(' ')].filter(Boolean).join('\n')], [$t('Nationaliteit'), d.nationality], [$t('In België sinds'), d.be_since], [$t('Ander verbond'), [d.other_federation, d.other_ranking].filter(Boolean).join(', ')], [$t('Tweede ouder'), d.parent2_email], [$t('G-sporter'), d.g_sport && $t('Ja')], [$t('Getekend'), d.signed_on && $t`Op ${DATE(d.signed_on)}${d.signed_parent ? $t(', ook door de ouder') : ''}`]]),
					!d.street && note($t('Wie eerst kwam proberen, vult dit later aan met de persoonlijke link. Je kunt het ook zelf invullen.'))),
				(d.training || p.write) && card($t('Proefles'), p.write && !done && btn(d.training ? $t('Andere proefles') : $t('Proefles kiezen'), async () => {
					const s = h('select', {}, h('option', { value: '' }, $t('Geen')), p.lessons.map(([id, t]) => h('option', { value: id }, t))); s.value = d.training || ''
					ask($t('Proefles'), h('label', {}, $t('Training'), s), [[$t('Bewaren'), async () => { await api('POST', 'part/applicant/record', { id: r.id, values: { training: s.value, came: '', status: s.value ? 'trial' : d.status === 'trial' ? 'new' : d.status } }); await refresh() }, 'primary']])
				}), h('p', {}, d.training ? p.lessons.find((l) => l[0] === d.training)?.[1] || $t('Deze training is er niet meer.') : $t('Nog geen proefles gekozen.')), d.training && note(d.came ? (d.came === 'yes' ? $t('Is komen proberen.') : $t('Is niet gekomen.')) : $t('De trainer duidt bij de training aan of de persoon gekomen is.'))),
				d.note && card($t('Nota'), null, h('p', { class: 'ttc-text' }, d.note))]
		},
	}

	// --- extracts from the criminal record ---
	const YEARS = 3
	const ends = (r) => `${Number(r.data.issued_on.slice(0, 4)) + YEARS}${r.data.issued_on.slice(4)}`
	const clearance = {
		add: $t('Uittreksel toevoegen'), sort: by((r) => r.data.issued_on), title: (r) => r.data.name,
		list: (p, refresh, redraw, notes) => {
			const plain = (n) => n.toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''), have = new Set(p.records.map((r) => plain(r.data.name))), missing = (p.trainers || []).filter((n) => !have.has(plain(n)))
			const add = (name = '') => editor(p, null, refresh, { title: $t('Nieuw uittreksel'), start: { name, role: name ? $t('Trainer') : '' } })
			const state = (r) => ends(r) <= today() ? [$t('Ouder dan 3 jaar'), 'bad'] : ends(r) <= new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10) ? [$t('Bijna 3 jaar oud'), 'wait'] : [$t('In orde'), 'ok']
			return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, p.label), h('p', { class: 'ttc-muted' }, $t('Wie met jongeren werkt en van wanneer het getoonde uittreksel is'))), p.write && btn($t('Uittreksel toevoegen'), async () => add(), 'primary')), ...notes,
				missing.length > 0 && card($t`Nog niet getoond (${missing.length})`, null, h('ul', { class: 'ttc-present' }, missing.map((n) => h('li', {}, h('strong', {}, n), p.write && btn($t('Invullen'), async () => add(n), ''))))),
				h('div', { class: 'ttc-sheet' }, table(p, p.records.slice().sort(by((r) => r.data.issued_on)), ['name', 'role', 'issued_on', [$t('Stand'), (r) => { const [t, c] = state(r); return h('span', { class: 'ttc-tag ' + c }, t) }]], (r) => editor(p, r, refresh), $t('Nog niets ingevuld.'))),
				note($t`Bewaar hier alleen van welke dag het uittreksel is, niet het document zelf. Club vraagt na ${YEARS} jaar een nieuw. De lijst “Nog niet getoond” zijn de actieve leden met “Trainer” op hun fiche.`)]
		},
	}

	// --- helpers from outside, on the page of an event ---
	const guests = (p, r, refresh) => {
		const set = child(p, 'guest_open'), G = child(p, 'guest_help')
		if (!start().alone || !set || !G || r.data.template) return null
		const now = set.records.find((x) => x.data.event === r.id), list = G.records.filter((x) => x.data.event === r.id).sort(by((x) => x.data.name))
		const task = (x) => { const s = p.children.volunteer_signup?.records.find((y) => y.id === x.data.signup), t = s && p.children.volunteer_task?.records.find((y) => y.id === s.data.task), b = s && p.children.volunteer_slot?.records.find((y) => y.id === s.data.slot); return t && b ? `${t.data.name}, ${DATE(b.data.day)} ${b.data.starts_at}` : $t('Niet meer ingeschreven') }
		return card(list.length ? $t`Helpers van buiten de club (${list.length})` : $t('Helpers van buiten de club'), h('div', { class: 'ttc-row' }, now && btn($t('Link kopiëren'), async () => copy(`${location.origin}${base}/helpen/${now.data.token}`)), set.write && btn(now ? $t('Instellingen') : $t('Inschrijven openen'), async () => editor(set, now || null, refresh, { title: $t('Helpers van buiten de club'), ...(now ? {} : { set: { event: r.id } }) }), now ? '' : 'primary')),
			!now ? h('p', { class: 'ttc-muted' }, $t('Laat ouders, vrienden en buren zelf een taak kiezen. Je krijgt een link om door te sturen. Zij zien alleen de taken waar nog helpers nodig zijn, geen namen.')) : [h('p', { class: 'ttc-muted', style: 'margin-bottom:10px' }, now.data.open && (r.data.ends_on ?? r.data.starts_on) >= today() ? $t('Inschrijven is open') : $t('Gesloten')),
				table(G, list, [[$t('Naam'), (x) => x.data.name], [$t('Taak'), task], [$t('Telefoon'), (x) => x.data.phone || '–']], (x) => ask(x.data.name, [facts([[$t('Taak'), task(x)], [$t('Telefoon'), x.data.phone && h('a', { href: 'tel:' + x.data.phone.replace(/[^\d+]/g, '') }, x.data.phone)], [$t('E-mailadres'), x.data.email && h('a', { href: 'mailto:' + x.data.email }, x.data.email)]]), note($t('Weghalen doe je in het rooster hierboven. Deze contactgegevens verdwijnen drie maanden na het evenement.'))], []), $t('Nog niemand.'))])
	}

	// --- the club in figures ---
	const later = (f) => { const box = h('div', {}, h('p', { class: 'ttc-muted' }, $t('Laden…'))); f().then((x) => box.replaceChildren(...[x].flat().filter(Boolean))).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message))); return box }
	const rows = (list, columns) => h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, columns.map((c, n) => h('th', { class: n ? 'num' : null }, c[0])))), h('tbody', {}, list.map((x) => h('tr', {}, columns.map((c, n) => h('td', { class: n ? 'num' : null }, c[1](x))))))))
	const reportYear = () => Number(location.hash.split('/')[1]) || Number(today().slice(0, 4)) - (today().slice(5) < '07-01' ? 1 : 0)
	const report = () => {
		const y = reportYear(), last = Number(today().slice(0, 4)) - (today().slice(5) < '07-01' ? 1 : 0), pick = h('select', { 'aria-label': $t('Seizoen'), onchange: () => go('cijfers/' + pick.value) }, Array.from({ length: 6 }, (_, n) => last - n).map((n) => h('option', { value: String(n) }, `${n}-${n + 1}`)))
		pick.value = String(y)
		return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, $t('Cijfers van de club')), h('p', { class: 'ttc-muted' }, $t`Seizoen ${y}-${y + 1}, van 1 juli tot 30 juni`)), h('div', { class: 'ttc-row' }, pick, btn($t('Afdrukken of als PDF bewaren'), async () => window.print()))), later(async () => {
			const d = await api('GET', 'report/' + y), m = d.members, count = (title, list) => card(title, null, rows(list, [['', (x) => $t(x[0])], [$t('Leden'), (x) => String(x[1])], [$t('Deel'), (x) => m.count ? `${Math.round(100 * x[1] / m.count)}%` : '–']]))
			return [h('div', { class: 'ttc-cols even' }, card($t('Leden'), null, facts([[$t('Actieve leden vandaag'), String(m.count)], [$t('Nieuw dit seizoen'), String(m.new)], m.left !== null && [$t('Gestopt dit seizoen'), String(m.left)]]), note($t('“Nieuw” telt de datum “Lid sinds” op de ledenfiche.'))), count($t('Leeftijd vandaag'), m.ages), count($t('Geslacht'), m.sexes), count($t('Statuut'), m.kinds)),
				d.groups && card($t('Trainingen'), null, d.groups.length ? rows(d.groups, [[$t('Groep'), (g) => g.name], [$t('Spelers'), (g) => String(g.members)], [$t('Trainingen'), (g) => String(g.held)], [$t('Ingevuld'), (g) => String(g.noted)], [$t('Gemiddeld aanwezig'), (g) => g.average === null ? '–' : `${String(g.average).replace('.', ',')}${g.share === null ? '' : ` (${g.share}%)`}`]]) : note($t('Nog geen groepen.'))),
				d.teams && card($t('Competitie'), null, d.teams.length ? rows(d.teams, [[$t('Ploeg'), (t) => [$t`Ploeg ${t.name}`, h('span', { class: 'ttc-under ttc-muted ttc-small' }, t.division)]], [$t('Gewonnen'), (t) => String(t.won)], [$t('Gelijk'), (t) => String(t.draw)], [$t('Verloren'), (t) => String(t.lost)], [$t('Plaats nu'), (t) => t.place ? $t`${t.place[0]} van ${t.place[1]}` : '–']]) : note($t('Nog geen uitslagen in dit seizoen.'))),
				d.events && card($t('Evenementen en helpers'), null, d.events.length ? rows(d.events, [[$t('Evenement'), (e) => [e.title, h('span', { class: 'ttc-under ttc-muted ttc-small' }, DATE(e.day))]], [$t('Helpers'), (e) => String(e.people)], [$t('Plaatsen ingevuld'), (e) => e.needed ? $t`${e.filled} van ${e.needed}` : String(e.filled)]]) : note($t('Geen evenementen in dit seizoen.')))]
		})]
	}

	// --- the matches of one week ---
	const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => { const t = new Intl.DateTimeFormat($loc, { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z')); return t[0].toUpperCase() + t.slice(1) }
	const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
	const week = (on) => later(async () => {
		const d = await api('GET', 'sport/week/' + on), played = d.matches.filter((m) => m.score), n = (r) => played.filter((m) => m.result === r).length, WORD = { 1: [$t('Gewonnen'), 'ok'], 0: [$t('Gelijk'), 'wait'], '-1': [$t('Verloren'), 'bad'] }
		const wins = (m) => m.players.map((x) => $t`${x.name} ${x.won} van ${x.played}`).join(', ')
		const text = () => [$t`Uitslagen van ${day(d.from, { day: 'numeric', month: 'long' })} tot ${day(d.until, { day: 'numeric', month: 'long' })}`, '', ...d.matches.map((m) => `${m.home_team} – ${m.away_team}: ${m.score ? m.score.join('-') : $t`${day(m.day, { weekday: 'long' }).toLowerCase()} om ${m.time}`}${m.note ? ` ${m.note}` : ''}${m.players.length ? `\n  ${wins(m)}` : ''}`)].join('\n')
		return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, $t('Uitslagen van de week')), h('p', { class: 'ttc-muted' }, $t`${day(d.from, { day: 'numeric', month: 'long' })} tot ${day(d.until, { day: 'numeric', month: 'long', year: 'numeric' })}`)),
			h('div', { class: 'ttc-row' }, btn($t('Vorige week'), async () => go('ic_team/w-' + plus(d.from, -7))), btn($t('Volgende week'), async () => go('ic_team/w-' + plus(d.from, 7))), d.matches.length > 0 && btn($t('Tekst kopiëren'), async () => copy(text())), btn($t('Afdrukken'), async () => window.print()))),
			played.length > 0 && h('p', { style: 'margin-bottom:12px' }, $t`${n(1)} gewonnen, ${n(0)} gelijk en ${n(-1)} verloren.`),
			d.matches.length ? h('div', { class: 'ttc-sheet' }, table({}, d.matches.map((m) => ({ data: {}, ...m })), [[$t('Wedstrijd'), (m) => [`${m.home_team} – ${m.away_team}`, h('span', { class: 'ttc-under ttc-muted ttc-small' }, $t`Ploeg ${m.team}, ${m.division}`)]], [$t('Wanneer'), (m) => `${day(m.day, { weekday: 'short', day: 'numeric', month: 'short' })} ${m.time}`, 'opt'], [$t('Onze spelers'), (m) => wins(m) || '–'], [$t('Uitslag'), (m) => m.score ? h('span', { class: 'ttc-tag ' + WORD[m.result][1] }, h('span', { class: 'hidden-visually' }, WORD[m.result][0] + ' '), `${m.score.join('-')}${m.note ? ` ${m.note}` : ''}`) : '–']], (m) => go('ic_team/m-' + m.id), '')) : card($t('Geen wedstrijden'), null, h('p', {}, $t('In deze week zijn er geen wedstrijden.')))]
	})

	return { views: { applicant: applicants, clearance }, invite, send, guests, report, week }
}
