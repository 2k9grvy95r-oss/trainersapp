/* The parts for trainers and teams in the Club app: trainings, competition, following players and injuries. See SportParts.php. */
window.ttcSport = (k) => {
	'use strict'
	const { h, api, btn, run, say, ask, editor, child, table, menu, show, by, today, go, sub, choose, download, start, preparation } = k
	const DATE = { type: 'date' }
	const day = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat($loc, { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
	const long = (d) => { const t = day(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1) }
	const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
	const hours = (a, b) => [a, b].filter(Boolean).join('–')
	const kids = (p, name) => p.children[name]?.records || []
	const nameOf = (p, id) => { const n = p.names?.[id]; return n ? `${n.first} ${n.last}` : $t('Onbekend') }
	const byName = (p) => by((id) => p.names?.[id]?.last, (id) => p.names?.[id]?.first)
	const actives = (p) => Object.keys(p.names || {}).filter((id) => p.names[id].active).sort(byName(p))
	const options = (p) => actives(p).map((id) => [id, `${p.names[id].last} ${p.names[id].first}`])
	const card = (title, button, ...rest) => h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, title), button), ...rest)
	const back = (part, text) => h('p', { class: 'ttc-back' }, h('a', { href: '#' + part }, '← ' + text))
	const head = (title, under, ...buttons) => h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, title), under && h('p', { class: 'ttc-muted' }, under)), h('div', { class: 'ttc-row' }, buttons))
	const gone = (part) => { go(part); return [] }
	const mayInjury = () => start().parts.some((x) => x.part === 'injury')

	// Choose several players at once.
	const pickPlayers = (p, title, off, done) => {
		const boxes = options(p).filter(([id]) => !off.includes(id)).map(([id, name]) => [id, h('input', { type: 'checkbox' }), name])
		const find = h('input', { type: 'search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken'), oninput: () => { for (const [, b, name] of boxes) b.parentElement.hidden = !name.toLowerCase().includes(find.value.toLowerCase()) } })
		ask(title, boxes.length ? [find, h('div', { class: 'ttc-ticks' }, boxes.map(([, b, name]) => h('label', { class: 'inline' }, b, name)))] : h('p', {}, $t('Iedereen staat er al bij.')),
			[boxes.length > 0 && [$t('Toevoegen'), async () => { const ids = boxes.filter(([, b]) => b.checked).map(([id]) => id); if (!ids.length) throw new Error($t('Kies minstens één speler.')); await done(ids) }, 'primary']])
	}

	// --- trainings ---
	const away = window.ttcAway(h)
	const STATUS = [['present', $t('Aanwezig')], ['late', $t('Te laat')], ['excused', $t('Verwittigd')], ['absent', $t('Afwezig')]]
	const membersOf = (p, group) => kids(p, 'training_member').filter((x) => x.data.group === group).sort((a, b) => byName(p)(a.data.player, b.data.player))
	/** What everyone said for a training. Who is away on that day and said nothing for this one, does not come. */
	const presenceOf = (p, training) => {
		const all = new Map(kids(p, 'training_presence').filter((x) => x.data.training === training).map((x) => [x.data.player, x.data])), t = p.away?.length && kids(p, 'training').find((x) => x.id === training)
		if (t) for (const m of membersOf(p, t.data.group)) { const a = !all.get(m.data.player)?.reply && away.find(p.away, m.data.player, t.data.date, 'training'); if (a) all.set(m.data.player, { ...all.get(m.data.player), reply: 'no', reason: a.note || $t('Afwezig gemeld') }) }
		return all
	}
	/** Who is away the coming time; a trainer can fill it in for them. */
	const awayCard = (p, refresh) => {
		const list = (p.away || []).filter((a) => a.until >= today() && p.names[a.player]), known = options(p)
		const dialog = (id, a) => { const f = away.form(a); ask($t`${nameOf(p, id)}: afwezig`, f.el, [[$t('Bewaren'), async () => { await api('POST', `more/away/${id}`, { id: a?.id || '', values: f.value() }); await refresh() }, 'primary'], a && [$t('Wissen'), async () => { await api('POST', `more/away/${id}`, { id: a.id, delete: true }); await refresh() }]].filter(Boolean)) }
		const add = h('select', { 'aria-label': $t('Lid dat afwezig is') }, h('option', { value: '' }, $t('Lid toevoegen…')), known.map(([id, n]) => h('option', { value: id }, n)))
		add.addEventListener('change', () => { if (add.value) dialog(add.value, null); add.value = '' })
		return (p.write || list.length > 0) && card($t('Afwezig'), null, h('p', { class: 'ttc-muted ttc-small' }, $t('Leden en ouders vullen dit zelf in op hun pagina.')), list.length > 0 && h('ul', { class: 'ttc-present' }, list.map((a) => h('li', {}, h('div', { class: 'ttc-present-who' }, h('strong', {}, nameOf(p, a.player)), h('span', { class: 'ttc-under ttc-small' }, away.days(a)), h('span', { class: 'ttc-under ttc-muted ttc-small' }, away.text(a).join(' · '))), p.write && btn($t('Wijzigen'), async () => dialog(a.player, a))))), p.write && h('div', { style: 'max-width:300px;margin-top:12px' }, add))
	}
	const groupName = (p, id) => p.records.find((x) => x.id === id)?.data.name || $t('Groep')
	const trainingColumns = (p) => [
		[$t('Wanneer'), (t) => [day(t.data.date), h('span', { class: 'ttc-under ttc-muted ttc-small' }, hours(t.data.start_time, t.data.end_time))]],
		[$t('Groep'), (t) => groupName(p, t.data.group)],
		[$t('Plaats'), (t) => t.data.location || '–', 'opt'],
		[$t('Spelers'), (t) => {
			if (t.data.cancelled) return h('span', { class: 'ttc-tag bad' }, $t('Gaat niet door'))
			const there = [...presenceOf(p, t.id).values()], n = (f) => there.filter(f).length
			if (there.some((x) => x.status)) return $t`${n((x) => ['present', 'late'].includes(x.status))} aanwezig`
			return [t.data.prepared !== null && t.data.prepared !== undefined && h('span', { class: 'ttc-tag ok' }, $t('Voorbereid')), ' ', $t`${n((x) => x.reply === 'yes')} komen`, n((x) => x.reply === 'no') > 0 && $t`, ${n((x) => x.reply === 'no')} niet`]
		}]]
	const openTraining = (t) => go(`training_group/t-${t.id}`)
	const newTraining = (p, group, refresh) => {
		const t = child(p, 'training')
		editor(t, null, refresh, { title: $t('Nieuwe training'), set: { group }, start: { date: today(), ...firstSlot(p, group) }, hide: ['cancelled', 'report'] })
	}
	const firstSlot = (p, group) => { const s = kids(p, 'training_slot').find((x) => x.data.group === group)?.data; return s ? { start_time: s.start_time, end_time: s.end_time, location: s.location } : {} }

	const trainingsPage = (p, refresh, notes) => {
		const soon = kids(p, 'training').filter((t) => t.data.date >= today() && t.data.date <= plus(today(), 14)).sort(by((t) => t.data.date, (t) => t.data.start_time))
		const open = kids(p, 'training').filter((t) => t.data.date < today() && t.data.date >= plus(today(), -21) && !t.data.cancelled && ![...presenceOf(p, t.id).values()].some((x) => x.status)).sort(by((t) => t.data.date))
		const closed = child(p, 'training_closed')
		return [head($t('Trainingen'), ((n) => `${n} ${n === 1 ? $t('groep') : $t('groepen')}`)(p.records.filter((g) => g.data.active).length), p.write && btn($t('Groep toevoegen'), async () => editor(p, null, refresh, { title: $t('Nieuwe groep'), saved: async (id) => { go(`training_group/${id}`); await refresh() } }), 'primary')), ...notes,
			open.length > 0 && card($t('Aanwezigheden nog in te vullen'), null, table(child(p, 'training'), open, trainingColumns(p), openTraining, '')),
			card($t('Komende twee weken'), null, table(child(p, 'training'), soon, trainingColumns(p), openTraining, $t('Er zijn nog geen trainingen gepland. Open een groep en kies “Trainingen plannen”.'))),
			card($t('Groepen'), null, table(p, p.records.slice().sort(by((g) => (g.data.active ? 0 : 1), (g) => g.data.name)), ['name', 'trainer', [$t('Vaste momenten'), (g) => kids(p, 'training_slot').filter((s) => s.data.group === g.id).sort(by((s) => s.data.weekday)).map((s) => h('div', {}, `${show(child(p, 'training_slot').fields.find((f) => f.name === 'weekday'), s.data.weekday)} ${hours(s.data.start_time, s.data.end_time)}`))], [$t('Spelers'), (g) => String(membersOf(p, g.id).length), 'num']], (g) => go(`training_group/${g.id}`), $t('Maak je eerste groep.'))),
			awayCard(p, refresh),
			card($t('Geen training'), p.write && btn($t('Periode toevoegen'), async () => editor(closed, null, refresh, { title: $t('Geen training') })),
				h('p', { class: 'ttc-muted ttc-small', style: 'margin-bottom:8px' }, $t('Vakanties en dagen dat de zaal dicht is. Bij het plannen worden die overgeslagen.')), table(closed, closed.records.filter((x) => x.data.until_on >= today()).sort(by((x) => x.data.from_on)), ['reason', 'from_on', 'until_on'], (x) => editor(closed, x, refresh), $t('Niets ingevuld.')))]
	}

	const planDialog = (p, g, refresh) => {
		const y = Number(today().slice(0, 4)) + (today().slice(5) > '06-30' ? 1 : 0)
		const from = h('input', { type: 'date', value: today() }), until = h('input', { type: 'date', value: `${y}-06-30` })
		ask($t('Trainingen plannen'), [h('p', {}, $t`Voor ${g.data.name}, op de vaste momenten. Trainingen die er al staan, blijven zoals ze zijn.`), h('div', { class: 'ttc-grid' }, h('label', {}, $t('Van'), from), h('label', {}, $t('Tot en met'), until))], [[$t('Plannen'), async () => {
			const r = await api('POST', 'sport/plan', { group: g.id, from: from.value, until: until.value })
			await refresh()
			say($t`${r.made} trainingen gepland${r.skipped ? $t`, ${r.skipped} dagen overgeslagen omdat er geen training is` : ''}.`)
		}, 'primary']])
	}
	const groupPage = (p, g, refresh) => {
		const slots = child(p, 'training_slot'), members = membersOf(p, g.id), all = kids(p, 'training').filter((t) => t.data.group === g.id)
		const next = all.filter((t) => t.data.date >= today()).sort(by((t) => t.data.date)), past = all.filter((t) => t.data.date < today() && !t.data.cancelled).sort(by((t) => t.data.date)).reverse()
		const counted = past.filter((t) => [...presenceOf(p, t.id).values()].some((x) => x.status)), maps = counted.map((t) => presenceOf(p, t.id))
		const share = (id) => { const rows = maps.map((m) => m.get(id)?.status).filter(Boolean); return rows.length ? $t`${rows.filter((s) => s === 'present' || s === 'late').length} van ${rows.length}` : '–' }
		return [back('training_group', $t('Trainingen')), head(g.data.name, g.data.trainer && $t`Trainer: ${g.data.trainer}`, p.write && btn($t('Wijzigen'), async () => editor(p, g, refresh, { deleted: async () => { go('training_group'); await refresh() } })), p.write && kids(p, 'training_slot').some((s) => s.data.group === g.id) && btn($t('Trainingen plannen'), async () => planDialog(p, g, refresh), 'primary')),
			g.data.note && h('p', { class: 'ttc-note ttc-text' }, g.data.note),
			g.data.free && h('p', { class: 'ttc-note' }, $t`Vrij spelen: elk actief lid kan zich inschrijven${g.data.places ? $t`, tot ${g.data.places} per keer` : ''}. Je hoeft hier geen spelers toe te voegen.`),
			h('div', { class: 'ttc-cols' }, h('div', {},
				card($t('Komende trainingen'), p.write && btn($t('Training toevoegen'), async () => newTraining(p, g.id, refresh)), table(child(p, 'training'), next.slice(0, 12), trainingColumns(p).filter((c) => c[0] !== $t('Groep')), openTraining, $t('Nog niets gepland.')), next.length > 12 && h('p', { class: 'ttc-muted ttc-small' }, $t`En nog ${next.length - 12} later.`)),
				past.length > 0 && card($t('Voorbije trainingen'), null, table(child(p, 'training'), past.slice(0, 20), trainingColumns(p).filter((c) => c[0] !== $t('Groep')), openTraining, ''))), h('div', {},
				card($t('Vaste momenten'), p.write && btn($t('Moment toevoegen'), async () => editor(slots, null, refresh, { title: $t('Nieuw vast moment'), set: { group: g.id } })), table(slots, kids(p, 'training_slot').filter((s) => s.data.group === g.id).sort(by((s) => s.data.weekday)), ['weekday', [$t('Uur'), (s) => hours(s.data.start_time, s.data.end_time)], 'location'], (s) => editor(slots, s, refresh), $t('Nog geen.'))),
				card($t`Spelers (${members.length})`, p.write && btn($t('Spelers toevoegen'), async () => pickPlayers(p, $t`Spelers voor ${g.data.name}`, members.map((m) => m.data.player), async (ids) => { for (const id of ids) await api('POST', 'part/training_member/record', { id: null, values: { group: g.id, player: id } }); await refresh() })),
					table(child(p, 'training_member'), members, [[$t('Naam'), (m) => nameOf(p, m.data.player)], [$t('Aanwezig'), (m) => share(m.data.player), 'num']], (m) => ask(nameOf(p, m.data.player), h('p', {}, `${counted.length ? $t`Aanwezig: ${share(m.data.player)} trainingen.` : $t('Nog geen aanwezigheden ingevuld.')}`), [p.write && [$t('Uit deze groep halen'), async () => { await api('POST', `part/training_member/record/${m.id}/delete`); await refresh() }, 'error']]), $t('Nog niemand.')))))]
	}

	/** Who comes to try: not in the group, so apart from the rest. */
	const trialCard = (p, t) => {
		const box = h('div')
		const fill = (trials) => {
			const list = trials?.[t.id] || []
			box.replaceChildren(...(list.length ? [card($t`Komt proberen (${list.length})`, null, h('ul', { class: 'ttc-present' }, list.map((x) => {
				const age = x.birth && Number(t.data.date.slice(0, 4)) - Number(x.birth.slice(0, 4)) - (t.data.date.slice(5) < x.birth.slice(5) ? 1 : 0)
				return h('li', {}, h('div', { class: 'ttc-present-who' }, h('strong', {}, x.name), x.birth && h('span', { class: 'ttc-under ttc-muted ttc-small' }, $t`${age} jaar`)), h('div', { class: 'ttc-segment', role: 'group', 'aria-label': $t`Is ${x.name} gekomen?` }, [['yes', $t('Gekomen'), 's-present'], ['no', $t('Niet gekomen'), 's-absent']].map(([v, text, cls]) => {
					const b = h('button', { type: 'button', disabled: !p.write, 'aria-pressed': String(x.came === v), class: cls }, text)
					b.addEventListener('click', run(b, async () => fill((await api('POST', `sport/trial/${x.id}`, { came: x.came === v ? null : v === 'yes' })).trials)))
					return b
				})))
			})), h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:8px' }, $t('Het bestuur ziet of iemand gekomen is en neemt dan contact op.')))] : []))
		}
		fill(p.trials)
		return box
	}
	const trainingPage = (p, t, refresh) => {
		const known = presenceOf(p, t.id), group = p.records.find((x) => x.id === t.data.group), T = child(p, 'training')
		const ids = [...new Set([...membersOf(p, t.data.group).map((m) => m.data.player), ...known.keys()])].filter((id) => p.names[id]).sort(byName(p))
		const list = h('ul', { class: 'ttc-present' }), sum = h('p', { class: 'ttc-muted', role: 'status' })
		const hurt = new Map()
		const mark = async (status) => { // one by one or all together: shown at once, and back when it did not work
			const before = new Map(Object.keys(status).map((id) => [id, known.get(id)]))
			for (const [id, s] of Object.entries(status)) known.set(id, { ...known.get(id), status: s })
			fill()
			try { await api('POST', 'sport/presence', { training: t.id, status }) } catch (e) { for (const [id, x] of before) known.set(id, x); fill(); throw e }
		}
		const fill = () => {
			const n = (f) => ids.filter((id) => f(known.get(id) || {})).length
			sum.textContent = [$t`${n((x) => ['present', 'late'].includes(x.status))} aanwezig`, $t`${n((x) => x.reply === 'yes')} zeiden ja`, $t`${n((x) => x.reply === 'no')} zeiden nee`, $t`${n((x) => !x.reply)} zonder antwoord`].join(' · ')
			list.replaceChildren(...ids.map((id) => {
				const x = known.get(id) || {}
				return h('li', {}, h('div', { class: 'ttc-present-who' }, h('strong', {}, nameOf(p, id)), x.reply && h('span', { class: 'ttc-tag ' + (x.reply === 'yes' ? 'ok' : 'bad') }, x.reply === 'yes' ? $t('Komt') : $t('Komt niet')), hurt.get(id) && h('span', { class: 'ttc-tag wait' }, hurt.get(id)), x.reason && h('span', { class: 'ttc-under ttc-muted ttc-small' }, x.reason)),
					h('div', { class: 'ttc-segment', role: 'group', 'aria-label': $t`Aanwezigheid van ${nameOf(p, id)}` }, STATUS.map(([v, text]) => {
						const b = h('button', { type: 'button', disabled: !p.write, 'aria-pressed': String(x.status === v), class: 's-' + v }, text)
						b.addEventListener('click', run(b, () => mark({ [id]: x.status === v ? null : v })))
						return b
					})))
			}))
		}
		fill()
		if (mayInjury()) api('GET', 'part/injury').then((i) => { for (const r of i.records) if (r.data.status === 'active' && r.data.training !== 'full') hurt.set(r.data.player, r.data.training === 'no' ? $t('Niet trainen') : $t('Aangepast trainen')); fill() }).catch(() => {})
		const rest = () => ids.filter((id) => !known.get(id)?.status)
		return [back(`training_group/${t.data.group}`, group?.data.name || $t('Groep')),
			head(long(t.data.date), [group?.data.name, hours(t.data.start_time, t.data.end_time), t.data.location].filter(Boolean).join(' · '), p.write && btn($t('Wijzigen'), async () => editor(T, t, refresh, { title: day(t.data.date), deleted: async () => { go(`training_group/${t.data.group}`); await refresh() } }))),
			t.data.cancelled && h('p', { class: 'ttc-note bad' }, $t('Deze training gaat niet door. De spelers zien dat ook.')),
			h('div', { class: 'ttc-cols' }, card($t('Aanwezigheden'), p.write && ids.length > 0 && btn($t('De rest is aanwezig'), async () => { const left = rest(); if (!left.length) return say($t('Iedereen is al ingevuld.')); await mark(Object.fromEntries(left.map((id) => [id, known.get(id)?.reply === 'no' ? 'excused' : 'present']))) }), sum,
				ids.length ? list : h('p', { class: 'ttc-muted' }, $t('Deze groep heeft nog geen spelers.')), p.write && h('div', { style: 'margin-top:12px' }, btn($t('Andere speler toevoegen'), async () => pickPlayers(p, $t('Wie trainde mee?'), ids, async (more) => { await api('POST', 'sport/presence', { training: t.id, status: Object.fromEntries(more.map((id) => [id, 'present'])) }); await refresh() })))),
			h('div', {}, trialCard(p, t), ['plan', 'report'].map((n) => { const f = T.fields.find((x) => x.name === n); return card(n === 'plan' ? $t('Wat gaan we doen?') : $t('Hoe ging het?'), null, h('p', { class: 'ttc-text' + (t.data[n] ? '' : ' ttc-muted') }, t.data[n] || (p.write ? $t('Nog niets ingevuld. Kies “Wijzigen”.') : $t('Nog niets ingevuld.'))), h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:8px' }, f && n === 'plan' ? $t('De spelers en ouders zien dit.') : $t('Alleen wie hier in Club aan de trainingen kan, ziet dit.'))) }))), !t.data.cancelled && preparation(p, t)]
	}

	// --- competition ---
	let liveTimer = null
	const score = window.ttcScore(h, (body) => api('POST', 'sport/live', body))
	const result = (m) => m.data.score_home === null ? null : `${m.data.score_home}-${m.data.score_away}${m.data.score_note ? ` ${m.data.score_note}` : ''}${m.data.date === today() && !m.data.final ? $t(' tussenstand') : ''}`
	const won = (m) => { const [a, b] = m.data.home ? [m.data.score_home, m.data.score_away] : [m.data.score_away, m.data.score_home]; return a > b ? 'ok' : a < b ? 'bad' : 'wait' }
	const resultTag = (m) => m.data.score_home === null ? '–' : h('span', { class: 'ttc-tag ' + won(m) }, result(m))
	const teamName = (t) => $t`Ploeg ${t.data.name}`
	const pool = (t) => (t.data.division || '').replace(/ - /g, ', ')
	const tableOf = (p, t) => { try { return JSON.parse(kids(p, 'ic_table').find((x) => x.data.division_id === t.data.division_id)?.data.rows || '[]') } catch { return [] } }
	const matchesOf = (p, t) => kids(p, 'ic_match').filter((m) => m.data.team === t.id).sort(by((m) => m.data.date, (m) => m.data.start_time))
	const picksOf = (p, m) => kids(p, 'ic_pick').filter((x) => x.data.match === m.id)
	const openMatch = (m) => go(`ic_team/m-${m.id}`)
	const lineup = k.lineup(k, { away, awayCard, kids, nameOf, options, card, back, head, day, plus, teamName, pool, openMatch })
	const matchColumns = (p, withTeam) => [
		[$t('Wanneer'), (m) => [day(m.data.date), h('span', { class: 'ttc-under ttc-muted ttc-small' }, m.data.start_time)]],
		withTeam && [$t('Ploeg'), (m) => { const t = p.records.find((x) => x.id === m.data.team); return [teamName(t), h('span', { class: 'ttc-under ttc-muted ttc-small' }, pool(t))] }],
		[$t('Wedstrijd'), (m) => `${m.data.home_team} – ${m.data.away_team}`],
		[$t('Opstelling'), (m) => { if (m.data.score_home !== null) return '–'; const x = picksOf(p, m), n = x.filter((y) => y.data.picked).length; return n ? $t`${n} gekozen${m.data.published ? '' : $t(', nog niet bekend')}` : $t`${x.filter((y) => y.data.reply === 'yes').length} kunnen` }, 'opt'],
		[$t('Uitslag'), resultTag]].filter(Boolean)
	const teamsPage = (p, refresh, notes) => {
		const all = kids(p, 'ic_match').slice().sort(by((m) => m.data.date, (m) => m.data.start_time)), now = today()
		const soon = all.filter((m) => m.data.date >= now && m.data.date <= plus(now, 9)), last = all.filter((m) => m.data.date < now && m.data.date >= plus(now, -9))
		const next = all.find((m) => m.data.date >= now), f = p.federation || {}
		const fetched = f.club && h('p', { class: 'ttc-small ' + (f.error ? 'ttc-error' : 'ttc-muted'), style: 'margin-bottom:14px' }, $tx(f.error) || (f.at ? $t`Laatst opgehaald bij de federatie: ${new Intl.DateTimeFormat($loc, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(f.at * 1000))}` : $t('Nog niets opgehaald bij de federatie.')))
		const again = start().admin && f.club && btn($t('Nu ophalen'), async () => { say($t('Bezig met ophalen. Dat kan een halve minuut duren.')); try { await api('POST', 'admin/vttl', { club: f.club }) } finally { await refresh() } say($t('Bijgewerkt.')) })
		return [head($t('Competitie'), p.records.length ? $t`Seizoen ${p.records[0].data.season}` : null, again, p.records.length > 0 && btn($t('Spelerscijfers'), async () => go('ic_team/cijfers')), p.records.length > 0 && btn($t('Uitslagen van de week'), async () => go('ic_team/week')), next && btn($t('Ploegen opstellen'), async () => go('ic_team/opstelling')), all.some((m) => m.data.date === now) && btn($t('Live vandaag'), async () => go('ic_team/live'), 'primary')), ...notes, fetched,
			!p.records.length ? card($t('Nog geen ploegen'), null, h('p', {}, f.club ? $t`Bij de federatie zijn geen ploegen gevonden voor clubnummer ${f.club}.` : start().admin ? [$t('Vul bij '), h('a', { href: '#koppeling' }, start().alone ? $t('Instellingen') : $t('Koppeling')), $t(' het clubnummer van de federatie in. Dan komen de ploegen, de kalender en de uitslagen vanzelf.')] : $t('Een beheerder moet eerst het clubnummer van de federatie invullen.'))) : [
				card(soon.length ? $t('Deze week') : $t('Volgende wedstrijden'), null, table(p, soon.length ? soon : next ? all.filter((m) => m.data.date >= next.data.date && m.data.date <= plus(next.data.date, 3)) : [], matchColumns(p, true), openMatch, $t('Er zijn geen wedstrijden meer dit seizoen.'))),
				last.length > 0 && card($t('Laatste uitslagen'), null, table(p, last, matchColumns(p, true).filter((c) => c[0] !== $t('Opstelling')), openMatch, '')),
				card($t('Ploegen'), null, table(p, p.records.slice().sort(by((t) => t.data.name, (t) => t.data.division)), [[$t('Ploeg'), (t) => [teamName(t), h('span', { class: 'ttc-under ttc-muted ttc-small' }, pool(t))]], [$t('Plaats'), (t) => { const rows = tableOf(p, t), me = rows.find((r) => r.ours); return me ? $t`${me.pos} van ${rows.length}` : '–' }, 'num'], [$t('Spelers'), (t) => String(Object.keys(p.squads?.[t.id] || {}).length), 'num'], [$t('Kapitein'), (t) => t.data.captain ? nameOf(p, t.data.captain) : '–', 'opt']], (t) => go(`ic_team/${t.id}`), '')),
				h('p', { class: 'ttc-muted ttc-small' }, $t('Kalender, uitslagen en stand komen vanzelf van de federatie, ook tijdens een wedstrijd.'))]]
	}
	const standing = (rows) => h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['', $t('Ploeg'), $t('Gespeeld'), $t('Punten')].map((x, n) => h('th', { class: n > 1 ? 'num' : null }, x)))), h('tbody', {}, rows.map((r) => h('tr', { class: r.ours ? 'ttc-ours' : null }, h('td', { class: 'num' }, String(r.pos)), h('td', {}, r.team), h('td', { class: 'num' }, String(r.played)), h('td', { class: 'num' }, String(r.points)))))))
	const teamPage = (p, t, refresh) => {
		const hand = new Map(kids(p, 'ic_member').filter((x) => x.data.team === t.id).map((x) => [x.data.player, x.id])), members = Object.entries(p.squads?.[t.id] || {}).map(([player, played]) => ({ id: hand.get(player), played, data: { player } })).sort((a, b) => byName(p)(a.data.player, b.data.player)), rows = tableOf(p, t)
		return [back('ic_team', $t('Competitie')), head(teamName(t), pool(t), p.write && btn($t('Wijzigen'), async () => editor({ ...p, nodelete: true }, t, refresh, { title: $t`Ploeg ${t.data.name}`, refs: { captain: options(p) } }))),
			h('div', { class: 'ttc-cols' }, card($t('Wedstrijden'), null, table(p, matchesOf(p, t), matchColumns(p, false), openMatch, $t('Nog geen kalender.'))), h('div', {},
				rows.length > 0 && card($t('Stand'), null, standing(rows)),
				card($t`Spelers (${members.length})`, p.write && btn($t('Spelers toevoegen'), async () => pickPlayers(p, $t`Spelers van ploeg ${t.data.name}`, members.map((m) => m.data.player), async (ids) => { for (const id of ids) await api('POST', 'part/ic_member/record', { id: null, values: { team: t.id, player: id } }); await refresh() })),
					table(p, members, [[$t('Naam'), (m) => [nameOf(p, m.data.player), t.data.captain === m.data.player && h('span', { class: 'ttc-muted ttc-small' }, $t(' (kapitein)'))]], [$t('Klassement'), (m) => p.names[m.data.player]?.ranking || '–'], [$t('Gespeeld'), (m) => String(m.played), 'num']], (m) => ask(nameOf(p, m.data.player), h('p', {}, m.id ? $t`Speelt bij ploeg ${t.data.name}.` : $t('Staat hier vanzelf, omdat deze speler dit seizoen het vaakst voor deze ploeg speelde. Zet de speler bij een andere ploeg om dat te veranderen.')), [[$t('Cijfers bekijken'), async () => go(`ic_team/c-${m.data.player}`)], p.write && m.id && [$t('Uit deze ploeg halen'), async () => { await api('POST', `part/ic_member/record/${m.id}/delete`); await refresh() }, 'error']]), $t('Nog niemand. Wie voor deze ploeg speelt, komt hier vanzelf bij. Elke aangesloten speler kan zich op de gsm voor elke wedstrijd aanmelden.')))))]
	}
	/** The games of a match as the federation has them. */
	const games = (l) => {
		const who = (side, at) => at.map((n) => side.find((x) => x.at === n)?.name).filter(Boolean).join($t(' en ')) || '–'
		return h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, [$t('Thuis'), $t('Bezoekers'), $t('Sets')].map((x) => h('th', {}, x)))), h('tbody', {}, l.games.map((g) => h('tr', {}, h('td', { style: g.hs > g.as ? 'font-weight:700' : null }, who(l.home, g.h)), h('td', { style: g.as > g.hs ? 'font-weight:700' : null }, who(l.away, g.a)), h('td', {}, `${g.hs}-${g.as}`, h('span', { class: 'ttc-under ttc-muted ttc-small' }, g.sets.join(', '))))))))
	}
	const matchPage = (p, m, refresh) => {
		const t = p.records.find((x) => x.id === m.data.team), M = child(p, 'ic_match'), b = lineup.read(p), x = b.of(m.id), names = (r) => [...x.answers].filter(([id, a]) => a.reply === r && p.names[id]).map(([id]) => id)
		const box = h('div'), quiet = [...x.team.members].filter((id) => p.names[id] && !x.answers.get(id)?.reply)
		if (m.data.score_home !== null) api('GET', `sport/match/${m.id}`).then((r) => { if (r.lines) box.replaceChildren(card($t('Partijen'), null, games(r.lines))) }).catch(() => {})
		const line = (text, ids) => ids.length > 0 && h('div', {}, h('dt', {}, text), h('dd', {}, ids.map((id) => { const note = x.answers.get(id)?.note; return h('div', {}, nameOf(p, id), note && h('span', { class: 'ttc-muted ttc-small' }, ` “${note}”`)) })))
		return [back(`ic_team/${t.id}`, teamName(t)), head(`${m.data.home_team} – ${m.data.away_team}`, [long(m.data.date), m.data.start_time, pool(t)].filter(Boolean).join(' · '), m.data.date === today() && btn($t('Live'), async () => go('ic_team/live'), 'primary')),
			result(m) && h('p', { class: 'sc-score', style: 'margin-bottom:16px' }, result(m)),
			h('div', { class: 'ttc-cols' }, h('div', {}, box, lineup.box(p, b, x, refresh), m.data.score_home === null && before(p, m), m.data.score_home === null && card($t('Wie kan er?'), null, x.team.members.size || x.answers.size ? h('dl', { class: 'ttc-facts' }, line($t('Kan spelen'), names('yes')), line($t('Misschien'), names('maybe')), line($t('Kan niet'), names('no')), line($t('Geen antwoord'), quiet)) : h('p', { class: 'ttc-muted' }, $t('Voeg eerst spelers toe aan de ploeg.')))),
			h('div', {},
				card($t('Afspraak voor de ploeg'), p.write && btn($t('Wijzigen'), async () => editor({ ...M, nodelete: true }, m, refresh, { title: $t('Afspraak voor de ploeg') })), h('p', { class: 'ttc-text' + (m.data.note ? '' : ' ttc-muted') }, m.data.note || $t('Bijvoorbeeld waar en wanneer jullie vertrekken.'))),
				m.data.score_home === null && lineup.rides(p, m),
				card($t('Zaal'), null, m.data.venue ? h('a', { href: 'https://www.openstreetmap.org/search?query=' + encodeURIComponent(m.data.venue.split(', ').slice(1).join(', ') || m.data.venue), target: '_blank', rel: 'noopener noreferrer' }, m.data.venue) : h('p', { class: 'ttc-muted' }, $t('Niet bekend.')))))]
	}
	// --- figures of the players ---
	const figures = window.ttcFigures(h)
	const later = (f) => { const box = h('div', {}, h('p', { class: 'ttc-muted' }, $t('Laden…'))); f().then((x) => box.replaceChildren(...[x].flat().filter(Boolean))).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message))); return box }
	const WRONG = { none: $t('Geen federatienummer'), odd: $t('Dit is geen geldig nummer'), double: $t('Staat bij twee leden'), unknown: $t('Niet gevonden bij de federatie') }
	const figuresPage = (p) => {
		let sort = 'name', q = ''
		const box = h('div'), top = h('div', { class: 'ttc-row ttc-find' })
		const load = async (season) => {
			const d = await api('GET', `figures?season=${season}`)
			const list = d.rows.filter((r) => p.names[r.id]), cols = { name: byName(p), ranking: (a, b) => (figures.rank(a.ranking) ?? 999) - (figures.rank(b.ranking) ?? 999), played: (a, b) => b.played - a.played, won: (a, b) => (b.played ? b.won / b.played : -1) - (a.played ? a.won / a.played : -1) || b.played - a.played }
			const pick = h('select', { 'aria-label': $t('Seizoen'), onchange: () => load(pick.value).catch((e) => say(e.message, true)) }, d.seasons.map(([n, text]) => h('option', { value: String(n) }, text)))
			const order = h('select', { 'aria-label': $t('Volgorde'), onchange: () => { sort = order.value; fill() } }, [['name', $t('Op naam')], ['ranking', $t('Op klassement')], ['played', $t('Meeste partijen')], ['won', $t('Meest gewonnen')]].map(([v, t]) => h('option', { value: v }, t)))
			const find = h('input', { type: 'search', class: 'ttc-search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken'), value: q, oninput: () => { q = find.value; fill() } })
			pick.value = String(d.season); order.value = sort
			const now = d.season === d.seasons[0][0]
			const out = h('div')
			const fill = () => out.replaceChildren(table(p, list.filter((r) => nameOf(p, r.id).toLowerCase().includes(q.toLowerCase())).sort((a, b) => sort === 'name' ? cols.name(a.id, b.id) : cols[sort](a, b) || cols.name(a.id, b.id)).map((r) => ({ id: r.id, data: {}, ...r })),
				[[$t('Speler'), (r) => `${p.names[r.id].last} ${p.names[r.id].first}`], [$t('Klassement'), (r) => r.ranking || '–'], now && [$t('Punten'), (r) => r.points ? String(r.points) : '–', 'num'], [$t('Partijen'), (r) => String(r.played), 'num'], [$t('Gewonnen'), (r) => r.played ? `${r.won} (${figures.pct(r.won, r.played)})` : '–', 'num'], [$t('Sets'), (r) => r.played ? `${r.sets_won}–${r.sets_lost}` : '–', 'num']].filter(Boolean), (r) => go(`ic_team/c-${r.id}`), $t('Niemand gevonden.')))
			fill()
			top.replaceChildren(h('div', {}, pick), h('div', {}, order), find)
			const mayFix = start().parts.some((x) => x.part === 'player' && x.level === 'write')
			box.replaceChildren(...[d.left !== 0 && h('p', { class: 'ttc-note' }, d.left === null ? $t('De cijfers worden vannacht of bij de volgende ophaling binnengehaald.') : $t('Vroegere seizoenen worden nog opgehaald. Dat gaat vanzelf en duurt enkele uren.')), h('div', { class: 'ttc-sheet', style: 'margin-bottom:18px' }, out),
				d.check.length > 0 && card($t`Federatienummers na te kijken (${d.check.length})`, null, h('p', { class: 'ttc-muted ttc-small', style: 'margin-bottom:8px' }, $t('Een lid is met de VTTL verbonden door het federatienummer op de ledenfiche.') + (mayFix ? $t(' Kies een lid om het nummer aan te passen.') : '')),
					table(p, d.check.filter((c) => p.names[c.id]).sort((a, b) => cols.name(a.id, b.id)).map((c) => ({ data: {}, ...c })), [[$t('Lid'), (c) => nameOf(p, c.id)], [$t('Nummer'), (c) => c.number || '–'], [$t('Wat'), (c) => c.what === 'double' ? `${WRONG.double}${c.name ? $t`, bij de federatie is dit ${c.name}` : ''}` : c.name ? $t`Bij de federatie is dit ${c.name}` : WRONG[c.what]]], mayFix ? (c) => go(`player/${c.id}`) : null, ''))].filter(Boolean))
		}
		load(0).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		return [back('ic_team', $t('Competitie')), head($t('Spelerscijfers'), $t('Alle partijen bij de federatie, interclub en tornooien')), top, box]
	}
	const playerPage = (p, id) => [back('ic_team/cijfers', $t('Spelerscijfers')), head(nameOf(p, id), p.names[id].ranking && $t`Klassement ${p.names[id].ranking}`), later(async () => figures.view(await api('GET', `figures/player/${id}`), (title, ...rest) => card(title, null, ...rest), (title, body) => ask(title, body, [])))]
	const before = (p, m) => {
		const box = h('div')
		api('GET', `figures/match/${m.id}`).then((d) => { if (d.pairs.length) box.replaceChildren(card($t`Eerder tegen ${d.club}`, null, table(p, d.pairs.filter((x) => p.names[x.player]).sort((a, b) => byName(p)(a.player, b.player) || b.played - a.played).map((x) => ({ id: x.player, data: {}, ...x })), [[$t('Onze speler'), (x) => nameOf(p, x.player)], [$t('Tegenstander'), (x) => `${x.name}${x.ranking ? ` (${x.ranking})` : ''}`], [$t('Gewonnen'), (x) => $t`${x.won} van ${x.played}`, 'num'], [$t('Laatst'), (x) => figures.day(x.last), 'opt']], (x) => go(`ic_team/c-${x.player}`), ''))) }).catch(() => {})
		return box
	}
	const livePage = () => {
		clearInterval(liveTimer)
		const box = h('div', {}, h('p', { class: 'ttc-muted' }, $t('Laden…')))
		const here = () => box.isConnected
		const draw = ({ matches }) => box.replaceChildren(...(matches.length ? matches.map((m) => {
			const again = () => load().catch(() => {})
			const play = (g) => { const d = h('dialog', { 'aria-label': $t('Tellen') }, h('div', {}, h('h3', {}, $t`Partij ${g.number}`), score.counter(m.id, g), h('div', { class: 'ttc-row', style: 'margin-top:14px' }, h('button', { type: 'button', onclick: () => d.close() }, $t('Sluiten'))))); d.addEventListener('close', () => { d.remove(); again() }); box.closest('main').append(d); d.showModal() }
			const add = () => {
				const ours = h('input', { list: 'ttc-ours', maxlength: 120, required: true }), theirs = h('input', { maxlength: 120 }), number = h('input', { type: 'number', min: 1, max: 30, value: String(Math.max(0, ...m.games.map((g) => g.number)) + 1) })
				ask($t('Partij starten'), [h('div', { class: 'ttc-grid' }, h('label', {}, $t('Partij'), number), h('label', {}, $t('Onze speler'), ours), h('label', {}, $t('Tegenstander'), theirs)), h('datalist', { id: 'ttc-ours' }, m.players.map((x) => h('option', { value: x })))], [[$t('Beginnen met tellen'), async () => { if (!ours.value.trim()) throw new Error($t('Vul onze speler in.')); if (m.games.some((g) => g.number === Number(number.value))) throw new Error($t('Deze partij bestaat al.')); setTimeout(() => play({ number: Number(number.value), ours: ours.value.trim(), theirs: theirs.value.trim(), best: 5, points: '', isNew: true })) }, 'primary']])
			}
			return card(`${m.home_team} – ${m.away_team}`, h('span', { class: 'sc-score' }, score.total(m).join(' – ')), h('p', { class: 'ttc-muted ttc-small' }, score.source(m)),
				m.games.length > 0 && h('ul', { class: 'sc-list' }, m.games.map((g) => score.line(g, m.may && ((x) => menu($t('Meer'), btn($t('Tellen'), async () => play(x)), btn($t('Partij weghalen'), async () => { draw(await api('POST', 'sport/live', { match: m.id, number: x.number, points: null })) })))))), m.may && h('div', { style: 'margin-top:12px' }, btn($t('Partij starten'), async () => add())))
		}) : [card($t('Vandaag'), null, h('p', {}, $t('Er zijn vandaag geen wedstrijden.')))]))
		const load = async () => { const got = await api('GET', 'sport/live'); if (here() && !document.querySelector('.ttc-more[open]')) draw(got) }
		setTimeout(() => load().catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message))))
		liveTimer = setInterval(() => { if (!here()) return clearInterval(liveTimer); if (!document.hidden && !document.querySelector('dialog[open]')) load().catch(() => {}) }, 12000)
		return [back('ic_team', $t('Competitie')), head($t('Live vandaag'), $t('De stand wordt vanzelf bijgewerkt.')), box]
	}

	// --- following players ---
	const ASPECTS = [['technique', $t('Techniek')], ['physical', $t('Fysiek')], ['mental', $t('Mentaal')], ['behaviour', $t('Gedrag')]]
	const stars = (n) => h('span', { class: 'ttc-stars', role: 'img', 'aria-label': n ? $t`${n} op 5` : $t('niet ingevuld') }, n ? '●'.repeat(n) + '○'.repeat(5 - n) : '–')
	const shared = (r) => h('span', { class: 'ttc-tag' + (r.data.shared ? ' ok' : '') }, r.data.shared ? $t('Speler ziet dit') : $t('Alleen trainers'))
	const SCALE = (r) => h('dl', { class: 'ttc-facts' }, ASPECTS.map(([n, text]) => h('div', {}, h('dt', {}, text), h('dd', {}, stars(r.data[n])))))
	const num = (v) => Number(String(v).replace(',', '.'))
	/** What someone reached, test by test: the last one, and whether that is better than before. */
	const testsOf = (p, id) => kids(p, 'fit_test').map((t) => ({ t, list: kids(p, 'fit_result').filter((r) => r.data.test === t.id && r.data.player === id).sort(by((r) => r.data.day)) })).filter((x) => x.list.length).sort((a, b) => a.t.data.name.localeCompare(b.t.data.name, 'nl'))
	const better = (t, a, b) => num(a) === num(b) ? null : (num(b) > num(a)) !== !!t.data.lower
	const change = (t, list) => { if (list.length < 2) return '–'; const x = better(t, list.at(-2).data.value, list.at(-1).data.value); return x === null ? $t('Gelijk') : h('span', { class: 'ttc-tag ' + (x ? 'ok' : 'wait') }, x ? $t('Beter') : $t('Minder goed')) }
	const withUnit = (t, v) => `${v}${t.data.unit ? ` ${t.data.unit}` : ''}`
	const testsCard = (p, id, refresh) => {
		const R = child(p, 'fit_result'), all = testsOf(p, id)
		if (!R || !kids(p, 'fit_test').length) return null
		return card($t('Fysieke testen'), null, table(p, all.map((x) => ({ id: x.t.id, data: {}, ...x })), [[$t('Test'), (x) => x.t.data.name], [$t('Laatste'), (x) => [withUnit(x.t, x.list.at(-1).data.value), h('span', { class: 'ttc-under ttc-muted ttc-small' }, show(DATE, x.list.at(-1).data.day))], 'num'], [$t('Tegenover vorige'), (x) => change(x.t, x.list)]], (x) => {
			ask(x.t.data.name, h('ul', { class: 'ttc-present' }, x.list.slice().reverse().map((r) => h('li', {}, h('span', {}, show(DATE, r.data.day)), h('strong', {}, withUnit(x.t, r.data.value)), p.write && h('button', { type: 'button', 'aria-label': $t`Uitslag van ${show(DATE, r.data.day)} wissen`, onclick: async (e) => { e.target.disabled = true; try { await api('POST', `part/fit_result/record/${r.id}/delete`); e.target.closest('dialog').close(); await refresh() } catch (y) { say(y.message, true) } } }, $t('Wissen'))))), [])
		}, $t('Nog geen testen gedaan.')))
	}
	const testsPage = (p, refresh) => {
		const T = child(p, 'fit_test'), tests = kids(p, 'fit_test').slice().sort(by((t) => t.data.name))
		return [back('assessment', $t('Opvolging')), head($t('Fysieke testen'), $t('Kies een test om uitslagen in te vullen of te vergelijken'), p.write && btn($t('Test toevoegen'), async () => editor(T, null, refresh, { title: $t('Nieuwe test') }), 'primary')),
			h('div', { class: 'ttc-sheet' }, table(p, tests, [[$t('Test'), (t) => [t.data.name, t.data.unit && h('span', { class: 'ttc-under ttc-muted ttc-small' }, $t`in ${t.data.unit}`)]], [$t('Spelers'), (t) => String(new Set(kids(p, 'fit_result').filter((r) => r.data.test === t.id).map((r) => r.data.player)).size), 'num'], [$t('Laatst'), (t) => show(DATE, kids(p, 'fit_result').filter((r) => r.data.test === t.id).map((r) => r.data.day).sort().pop()) || '–']], (t) => go(`assessment/test-${t.id}`), $t('Nog geen testen. Voorbeelden zijn touwtjespringen in 30 seconden of sprinten over 20 meter.')))]
	}
	const testPage = (p, t, refresh) => {
		const T = child(p, 'fit_test'), results = kids(p, 'fit_result').filter((r) => r.data.test === t.id), on = h('input', { type: 'date', value: today(), max: today(), 'aria-label': $t('Datum van de test') })
		const inputs = new Map(), of = (id) => results.filter((r) => r.data.player === id).sort(by((r) => r.data.day))
		const ids = actives(p).sort((a, b) => (of(b).length ? 1 : 0) - (of(a).length ? 1 : 0) || byName(p)(a, b))
		const find = h('input', { type: 'search', class: 'ttc-search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken'), oninput: () => { for (const [id, i] of inputs) i.closest('li').hidden = !nameOf(p, id).toLowerCase().includes(find.value.toLowerCase()) } })
		const list = h('ul', { class: 'ttc-present' }, ids.map((id) => {
			const i = h('input', { inputmode: 'decimal', maxlength: 10, style: 'width:110px', 'aria-label': $t`Uitslag van ${nameOf(p, id)}`, disabled: !p.write }), had = of(id).at(-1); inputs.set(id, i)
			return h('li', {}, h('div', { class: 'ttc-present-who' }, h('strong', {}, nameOf(p, id)), had && h('span', { class: 'ttc-under ttc-muted ttc-small' }, $t`${withUnit(t, had.data.value)} op ${show(DATE, had.data.day)}`)), i)
		}))
		const there = () => { for (const [id, i] of inputs) i.value = of(id).find((r) => r.data.day === on.value)?.data.value || '' }
		on.addEventListener('change', there); there()
		return [back('assessment/testen', $t('Fysieke testen')), head(t.data.name, [t.data.unit && $t`in ${t.data.unit}`, t.data.lower ? $t('lager is beter') : $t('hoger is beter')].filter(Boolean).join(', '), p.write && btn($t('Wijzigen'), async () => editor(T, t, refresh, { deleted: async () => { go('assessment/testen'); await refresh() } }))),
			t.data.info && h('p', { class: 'ttc-note ttc-text' }, t.data.info),
			card($t('Uitslagen invullen'), p.write && btn($t('Bewaren'), async () => {
				const todo = [...inputs].filter(([id, i]) => i.value.trim() !== (of(id).find((r) => r.data.day === on.value)?.data.value || '')), bad = todo.find(([, i]) => i.value.trim() && !/^\d{1,6}([.,]\d{1,3})?$/.test(i.value.trim()))
				if (!on.value) throw new Error($t('Kies een datum.'))
				if (bad) { bad[1].focus(); throw new Error($t`De uitslag van ${nameOf(p, bad[0])} is geen getal.`) }
				if (!todo.length) return say($t('Er is niets gewijzigd.'))
				for (const [id, i] of todo) { const r = of(id).find((x) => x.data.day === on.value); if (i.value.trim()) await api('POST', 'part/fit_result/record', { id: r?.id || null, values: r ? { value: i.value.trim() } : { test: t.id, player: id, day: on.value, value: i.value.trim() } }); else await api('POST', `part/fit_result/record/${r.id}/delete`) }
				await refresh(); say($t('Bewaard.'))
			}, 'primary'), h('div', { class: 'ttc-row ttc-find' }, on, find), list)]
	}
	const selfCard = (p, id) => {
		const list = kids(p, 'self_view').filter((r) => r.data.player === id).sort(by((r) => r.data.day)).reverse()
		return list.length > 0 && card($t`Hoe ${p.names[id].first} het zelf ziet`, null, list.slice(0, 1).map((r) => [h('p', { class: 'ttc-muted ttc-small', style: 'margin-bottom:10px' }, show(DATE, r.data.day)), SCALE(r), r.data.note && [h('h4', {}, $t('Wil werken aan')), h('p', { class: 'ttc-text' }, r.data.note)]]),
			list.length > 1 && h('details', {}, h('summary', {}, $t`Vroeger (${list.length - 1})`), list.slice(1).map((r) => h('div', { style: 'margin-top:12px' }, h('strong', {}, show(DATE, r.data.day)), SCALE(r), r.data.note && h('p', { class: 'ttc-text' }, r.data.note)))))
	}
	const followList = (p, refresh, notes) => {
		const ids = [...new Set([...actives(p), ...p.records.map((r) => r.data.player)])].filter((id) => p.names[id]).sort(byName(p)).map((id) => ({ id, data: {}, seen: p.records.filter((r) => r.data.player === id).map((r) => r.data.day).sort().pop(), goals: kids(p, 'goal').filter((g) => g.data.player === id && g.data.status === 'open').length }))
		const box = h('div'), find = h('input', { type: 'search', class: 'ttc-search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken'), oninput: () => fill() })
		const fill = () => box.replaceChildren(table(p, ids.filter((x) => nameOf(p, x.id).toLowerCase().includes(find.value.toLowerCase())), [[$t('Speler'), (x) => `${p.names[x.id].last} ${p.names[x.id].first}`], [$t('Laatste beoordeling'), (x) => x.seen ? show(DATE, x.seen) : '–'], [$t('Open doelen'), (x) => x.goals ? String(x.goals) : '–', 'num']], (x) => go(`assessment/${x.id}`), $t('Niemand gevonden.')))
		fill()
		return [head($t('Opvolging'), $t('Beoordelingen, doelen en testen per speler'), child(p, 'fit_test') && btn($t('Fysieke testen'), async () => go('assessment/testen'))), ...notes, h('div', { class: 'ttc-row ttc-find' }, find), h('div', { class: 'ttc-sheet' }, box)]
	}
	/** What this player can work on, from what was given after trainings and what is written. */
	const adviceCard = (p, id) => {
		if (!child(p, 'drill_rating')) return null
		const box = h('div', {}, h('p', { class: 'ttc-muted' }, $t('Laden…')))
		k.advice(id).then((x) => box.replaceChildren(x)).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		return card($t('Wat gaat goed en wat is moeilijk?'), null, box)
	}
	const followPage = (p, id, refresh) => {
		const goals = child(p, 'goal'), mine = p.records.filter((r) => r.data.player === id).sort(by((r) => r.data.day)).reverse(), g = kids(p, 'goal').filter((x) => x.data.player === id).sort(by((x) => ({ open: 0, achieved: 1, dropped: 2 })[x.data.status], (x) => x.data.target_date))
		return [back('assessment', $t('Opvolging')), head(nameOf(p, id), p.names[id].ranking && $t`Klassement ${p.names[id].ranking}`, p.write && btn($t('Beoordeling toevoegen'), async () => editor(p, null, refresh, { title: $t`Beoordeling van ${p.names[id].first}`, set: { player: id }, start: { day: today() } }), 'primary')),
			card($t('Doelen'), p.write && btn($t('Doel toevoegen'), async () => editor(goals, null, refresh, { title: $t('Nieuw doel'), set: { player: id } })), table(goals, g, ['title', 'target_date', 'status', [$t('Zichtbaar'), shared]], (x) => editor(goals, x, refresh), $t('Nog geen doelen.'))),
			adviceCard(p, id), testsCard(p, id, refresh), selfCard(p, id),
			mine.length ? mine.map((r) => card(show(DATE, r.data.day), h('div', { class: 'ttc-row' }, shared(r), p.write && btn($t('Wijzigen'), async () => editor(p, r, refresh, { title: $t`Beoordeling van ${p.names[id].first}` }))), r.data.author && h('p', { class: 'ttc-muted ttc-small', style: 'margin-bottom:10px' }, $t`Door ${r.data.author}`),
				h('dl', { class: 'ttc-facts' }, ASPECTS.map(([n, text]) => h('div', {}, h('dt', {}, text), h('dd', {}, stars(r.data[n]))))), ['strengths', 'next'].map((n) => r.data[n] && [h('h4', {}, n === 'strengths' ? $t('Wat gaat goed?') : $t('Waar werken we aan?')), h('p', { class: 'ttc-text' }, r.data[n])]))) : card($t('Beoordelingen'), null, h('p', { class: 'ttc-muted' }, $t('Nog geen beoordelingen.')))]
	}

	return {
		training_group: { wipe: $t('De groep, haar trainingen en alle aanwezigheden worden meteen gewist. Dat kan niet terug. Stopt de groep gewoon? Zet dan “Actieve groep” uit.'), list: (p, refresh, redraw, notes) => {
			const s = sub()
			if (!s) return trainingsPage(p, refresh, notes || [])
			const t = s.startsWith('t-') && kids(p, 'training').find((x) => x.id === s.slice(2)), g = p.records.find((x) => x.id === s)
			return t ? trainingPage(p, t, refresh) : g ? groupPage(p, g, refresh) : gone('training_group')
		} },
		ic_team: { list: (p, refresh, redraw, notes) => {
			const s = sub()
			if (!s) return teamsPage(p, refresh, notes || []).flat()
			if (s === 'live') return livePage()
			if (s === 'cijfers') return figuresPage(p)
			if (s === 'week' || s.startsWith('w-')) return [back('ic_team', $t('Competitie')), k.week(s === 'week' ? today() : s.slice(2))]
			if (s.startsWith('c-')) return p.names[s.slice(2)] ? playerPage(p, s.slice(2)) : gone('ic_team')
			if (s === 'opstelling') return lineup.board(p, refresh)
			const m = s.startsWith('m-') && kids(p, 'ic_match').find((x) => x.id === s.slice(2)), t = p.records.find((x) => x.id === s)
			return m ? matchPage(p, m, refresh) : t ? teamPage(p, t, refresh) : gone('ic_team')
		} },
		assessment: { list: (p, refresh, redraw, notes) => !sub() ? followList(p, refresh, notes || []) : sub() === 'testen' ? testsPage(p, refresh) : kids(p, 'fit_test').some((t) => `test-${t.id}` === sub()) ? testPage(p, kids(p, 'fit_test').find((t) => `test-${t.id}` === sub()), refresh) : p.names[sub()] ? followPage(p, sub(), refresh).flat().filter(Boolean) : gone('assessment') },
		injury: { add: $t('Blessure toevoegen'), sort: by((r) => (r.data.status === 'active' ? 0 : 1), (r) => r.data.start_date), text: (p, r) => nameOf(p, r.data.player), new: (p, refresh) => editor(p, null, refresh, { title: $t('Nieuwe blessure'), refs: { player: options(p) }, start: { start_date: today() } }),
			columns: (p) => [[$t('Speler'), (r) => nameOf(p, r.data.player)], 'what', 'start_date', 'expected_return', [$t('Trainen'), (r) => r.data.status === 'recovered' ? h('span', { class: 'ttc-tag ok' }, $t('Hersteld')) : h('span', { class: 'ttc-tag ' + ({ no: 'bad', adapted: 'wait', full: 'ok' })[r.data.training] }, show(p.fields.find((f) => f.name === 'training'), r.data.training))]],
			filter: [$t('Ook herstelde tonen'), (r) => r.data.status === 'recovered'], note: $t('De speler ziet de blessure, de datums en of trainen mag, en bij een minderjarige de ouders ook. De nota zien ze niet. Schrijf alleen op wat nodig is om veilig te trainen.'), wipe: $t('Alles over deze blessure wordt meteen gewist. Dat kan niet terug.') },
	}
}
