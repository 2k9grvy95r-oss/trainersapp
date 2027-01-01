/* Setting up the teams: who plays on which place, for one match or for a whole week. The rules are those of the federation that can
   be seen from the strength list; they only warn, a person decides. */
window.ttcLineup = (k, s) => {
	'use strict'
	const { h, api, btn, run, say, ask, child, by, today, go } = k
	const { away, awayCard, kids, nameOf, options, card, back, head, day, plus, teamName, pool, openMatch } = s
	const DAYS = [$t('maandag'), $t('dinsdag'), $t('woensdag'), $t('donderdag'), $t('vrijdag'), $t('zaterdag'), $t('zondag')]
	const LISTS = { men: $t('heren'), women: $t('dames'), veterans: $t('veteranen'), youth: $t('jeugd') }
	const REPLY = { yes: ['ok', $t('Kan spelen')], maybe: ['wait', $t('Misschien')], no: ['bad', $t('Kan niet')] }
	const weekday = (d) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1
	const monday = (d) => plus(d, 1 - weekday(d))
	let week = null // stays while Club is open

	const category = (division) => {
		const d = (division || '').toLowerCase()
		return /\b(beker|coupe|cup|pokal)\b/.test(d) ? 'cup' : /vrije\s?tijd|loisir|freizeit|recrea/.test(d) ? 'leisure' : /(veteran|v[ée]t[ée]ran|senioren)[^-]*$/.test(d) ? 'veterans' : /(jeugd|jeune|jugend|-\s?19|junior|cadet|kadet|miniem|minime|benjamin)[^-]*$/.test(d) ? 'youth' : /(dames|damen|femmes)[^-]*$/.test(d) ? 'women' : 'men'
	}
	const strength = (r) => { const m = /^([A-F])\s*(\d*)$/.exec((r || '').trim().toUpperCase()); return m ? (m[1].charCodeAt(0) - 65) * 100 + Number(m[2] || 0) : 10000 }

	/** Everything the rules need, worked out once for a page. */
	const read = (p) => {
		const teams = new Map(p.records.map((t) => [t.id, { t, cat: category(t.data.division), top: /super/i.test(t.data.division || ''), rank: /^[A-Z]$/.test(t.data.name) ? t.data.name.charCodeAt(0) - 65 : null, members: new Set() }]))
		for (const x of kids(p, 'ic_member')) teams.get(x.data.team)?.members.add(x.data.player)
		const index = new Map(kids(p, 'ic_index').map((x) => [x.data.player, x.data])), wish = new Map(kids(p, 'ic_wish').map((x) => [x.data.player, x.data]))
		const picks = new Map(), all = []
		for (const x of kids(p, 'ic_pick')) picks.has(x.data.match) ? picks.get(x.data.match).set(x.data.player, x.data) : picks.set(x.data.match, new Map([[x.data.player, x.data]]))
		for (const m of kids(p, 'ic_match')) {
			const team = teams.get(m.data.team)
			if (!team) continue
			const answers = new Map(picks.get(m.id) || []), size = team.t.data.size || (team.cat === 'men' ? 4 : 3), places = Array(size).fill(null), rest = []
			for (const [id, x] of [...answers].filter(([, x]) => x.picked).sort((a, b) => (a[1].position ?? 99) - (b[1].position ?? 99))) { const n = x.position; if (n >= 1 && n <= 12 && !places[n - 1]) { while (places.length < n) places.push(null); places[n - 1] = id } else rest.push(id) }
			for (const id of rest) { const n = places.indexOf(null); if (n < 0) places.push(id); else places[n] = id }
			// Away on that day, and nothing said for this match itself: they cannot play.
			if (m.data.score_home === null) for (const id of new Set([...team.members, ...answers.keys()])) { const x = answers.get(id), gone = !x?.reply && !x?.answer && away.find(p.away, id, m.data.date, 'match'); if (gone) answers.set(id, { ...x, reply: 'no', note: gone.note || $t('Afwezig gemeld') }) }
			let told = null
			try { told = JSON.parse(m.data.published || 'null') } catch { /* then it was not told */ }
			all.push({ m, team, size, places, answers, told, who: places.filter(Boolean) })
		}
		return { p, teams, index, wish, all, of: (id) => all.find((x) => x.m.id === id) }
	}
	const indexOf = (b, id, cat) => b.index.get(id)?.[cat] ?? null
	const near = (a, b) => a.m.data.date === b.m.data.date || (a.team.cat === b.team.cat && a.team.cat !== 'cup' && monday(a.m.data.date) === monday(b.m.data.date))
	const league = (x) => x.team.cat !== 'cup' && x.team.cat !== 'leisure'
	const never = (b, id, date) => (b.wish.get(id)?.never || '').split(',').includes(String(weekday(date)))
	/** The number of a place over all teams: place 1 of the B team is 5 for the men and 4 for the others. */
	const placeNumber = (b, x, position) => x.team.rank === null || x.team.top || !league(x) ? null : (x.team.rank - [...b.teams.values()].filter((t) => t.cat === x.team.cat && t.top && t.rank !== null && t.rank < x.team.rank).length) * (x.team.cat === 'men' ? 4 : 3) + position

	/** Why this player should not stand on this place. */
	const problems = (b, x, id, position) => {
		const out = [], name = nameOf(b.p, id), a = x.answers.get(id), cat = x.team.cat, date = x.m.data.date
		if (a?.answer === 'no') out.push($t`${name} zei dat het niet gaat.`)
		else if (a?.reply === 'no') out.push($t`${name} kan niet spelen.`)
		else if (!a?.reply && !a?.answer && away.find(b.p.away, id, date, 'match')) out.push($t`${name} is dan afwezig.`)
		if (never(b, id, date)) out.push($t`${name} speelt nooit op ${DAYS[weekday(date) - 1]}.`)
		for (const o of b.all) if (o !== x && near(o, x) && o.who.includes(id)) out.push($t`${name} staat ook bij ploeg ${o.team.t.data.name} (${day(o.m.data.date)}).`)
		if (!league(x) || x.team.top || ![...b.index.values()].some((i) => i[cat] != null)) return out
		const i = indexOf(b, id, cat)
		if (i === null) return [...out, $t`${name} staat niet op de sterktelijst van de ${LISTS[cat]}.`]
		const place = placeNumber(b, x, position)
		if (place === null) return out
		if (i < place) out.push($t`${name} heeft index ${i} en mag niet lager dan plaats ${i} spelen. Dit is plaats ${place} van de club.`)
		else {
			const nth = cat === 'men' ? 3 : 2
			for (const o of b.all) {
				if (o === x || o.team.cat !== cat || o.team.top || o.team.rank === null || o.team.rank >= x.team.rank || !near(o, x)) continue
				const other = o.who[nth - 1], j = other && other !== id ? indexOf(b, other, cat) : null
				if (j !== null && i < j) { out.push($t`${name} (index ${i}) is sterker dan ${nameOf(b.p, other)} (index ${j}), de ${nth === 3 ? 'derde' : 'tweede'} speler van ploeg ${o.team.t.data.name}.`); break }
			}
		}
		return out
	}
	const warnings = (b, x) => {
		if (!x.who.length) return []
		const out = [], cat = x.team.cat, min = x.team.top || !league(x) ? null : cat === 'men' ? 3 : 2
		if (min && x.who.length < min) out.push($t`Met minder dan ${min} spelers mag de wedstrijd niet gespeeld worden.`)
		else if (x.who.length < x.size) out.push($t`Er ${x.size - x.who.length === 1 ? $t('is nog 1 plaats') : $t`zijn nog ${x.size - x.who.length} plaatsen`} vrij.`)
		x.places.forEach((id, n) => id && out.push(...problems(b, x, id, n + 1)))
		if (league(x)) {
			const known = x.who.filter((id) => indexOf(b, id, cat) !== null), n = known.findIndex((id, i) => i > 0 && indexOf(b, id, cat) < indexOf(b, known[i - 1], cat))
			if (n > 0) out.push($t`De volgorde klopt niet: ${nameOf(b.p, known[n])} is sterker dan ${nameOf(b.p, known[n - 1])}.`)
		}
		if (cat === 'cup' && !/belgi/i.test(x.team.t.data.division || '')) {
			const squad = new Set(b.all.filter((o) => o.team === x.team && (o === x || o.m.data.date < x.m.data.date)).flatMap((o) => o.who))
			if (squad.size > 5) out.push($t('Een bekerploeg mag dit seizoen hoogstens vijf verschillende spelers gebruiken.'))
		}
		return [...new Set(out)]
	}
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
	const bench = (b, x) => [...x.answers].filter(([id, a]) => a.reply === 'yes' && b.p.names[id]?.active && !b.all.some((o) => (o === x || near(o, x)) && o.who.includes(id))).map(([id]) => id)
	const order = (b, cat) => (a, c) => (indexOf(b, a, cat) ?? 9999) - (indexOf(b, c, cat) ?? 9999) || strength(b.p.names[a]?.ranking) - strength(b.p.names[c]?.ranking) || nameOf(b.p, a).localeCompare(nameOf(b.p, c), 'nl')
	const under = (b, id, cat) => [b.p.names[id]?.ranking, indexOf(b, id, cat) !== null && $t`index ${indexOf(b, id, cat)}`].filter(Boolean).join(' · ')

	/** One match with its places. Used on the page of the match and on the board of the week. */
	const box = (p, b, x, refresh, title) => {
		const m = x.m, cat = x.team.cat, may = p.write && m.data.score_home === null && m.data.date >= today()
		const save = async (places) => { const l = places.map((v) => v || ''); while (l.length && !l[l.length - 1]) l.pop(); await api('POST', `more/lineup/${m.id}`, { players: l }); await refresh() }
		const put = (n, id) => { const l = x.places.slice(), from = id ? l.indexOf(id) : -1; if (from >= 0) l[from] = l[n]; l[n] = id; return save(l) }
		const choosePlayer = (n) => {
			const now = x.places[n], find = h('input', { type: 'search', class: 'ttc-search', placeholder: $t('Zoeken'), 'aria-label': $t('Zoeken'), oninput: () => fill() }), list = h('div', { class: 'mo-choose' }), bad = h('p', { class: 'ttc-error', role: 'alert' })
			const d = h('dialog', { 'aria-label': $t`Plaats ${n + 1}` }, h('div', {}, h('h3', {}, $t`Wie speelt op plaats ${n + 1}?`), h('p', { class: 'ttc-muted ttc-small' }, `${teamName(x.team.t)}, ${day(m.data.date)}`), find, bad, list, h('div', { class: 'ttc-row', style: 'margin-top:14px' }, now && btn($t('Plaats leegmaken'), async () => { d.close(); await put(n, null) }), h('button', { type: 'button', onclick: () => d.close() }, $t('Sluiten')))))
			const row = (id) => {
				const a = REPLY[x.answers.get(id)?.reply], here = x.places.indexOf(id), why = problems(b, x, id, n + 1)
				const el = h('button', { type: 'button', class: 'mo-who', 'aria-pressed': String(id === now) }, h('span', {}, h('strong', {}, nameOf(p, id)), h('span', { class: 'ttc-under ttc-muted ttc-small' }, [under(b, id, cat), here >= 0 && here !== n && $t`nu op plaats ${here + 1}`].filter(Boolean).join(' · ')), why.length > 0 && h('span', { class: 'ttc-under mo-why ttc-small' }, why.join(' '))), a && h('span', { class: 'ttc-tag ' + a[0] }, a[1]))
				el.addEventListener('click', async () => { bad.textContent = ''; el.disabled = true; try { if (id !== now) await put(n, id); d.close() } catch (e) { bad.textContent = e.message; el.disabled = false } })
				return el
			}
			const everyone = options(p).map(([id]) => id).sort(order(b, cat)), signed = everyone.filter((id) => ['yes', 'maybe'].includes(x.answers.get(id)?.reply)), own = everyone.filter((id) => !signed.includes(id) && x.team.members.has(id)), others = everyone.filter((id) => !signed.includes(id) && !own.includes(id))
			const fill = () => { const q = find.value.trim().toLowerCase(), f = (l) => l.filter((id) => !q || nameOf(p, id).toLowerCase().includes(q)), s = f(signed), a = f(own), c = f(others); list.replaceChildren(...[s.length > 0 && h('h4', {}, $t('Aangemeld')), ...s.map(row), a.length > 0 && h('h4', {}, $t('De ploeg')), ...a.map(row), c.length > 0 && h('h4', {}, $t('Andere leden')), ...c.map(row), !s.length && !a.length && !c.length && h('p', { class: 'ttc-muted' }, $t('Niemand gevonden.'))].filter(Boolean)) }
			fill()
			d.addEventListener('close', () => d.remove())
			k.main().append(d)
			d.showModal()
		}
		const notes = m.data.score_home === null ? warnings(b, x) : [], changed = x.told ? !same(x.told, x.who) : x.who.length > 0, left = bench(b, x)
		const fixed = [...x.team.members].filter((id) => p.names[id]?.active && !x.who.includes(id) && x.answers.get(id)?.reply !== 'no' && x.answers.get(id)?.answer !== 'no' && !never(b, id, m.data.date) && !b.all.some((o) => o !== x && near(o, x) && o.who.includes(id))).sort((a, c) => ['yes', undefined, null, 'maybe'].indexOf(x.answers.get(a)?.reply) - ['yes', undefined, null, 'maybe'].indexOf(x.answers.get(c)?.reply) || order(b, cat)(a, c))
		const sorted = [...x.who].sort(order(b, cat))
		return card(title || $t('Opstelling'), x.told && !changed ? h('span', { class: 'ttc-tag ok' }, $t('Bekendgemaakt')) : x.who.length > 0 && h('span', { class: 'ttc-tag wait' }, x.told ? $t('Gewijzigd, nog niet bekend') : $t('Nog niet bekend')),
			h('ol', { class: 'mo-places' }, x.places.map((id, n) => {
				const a = id && x.answers.get(id), said = !a ? null : a.answer === 'yes' ? ['ok', $t('Bevestigd')] : a.answer === 'no' ? ['bad', $t('Kan toch niet')] : REPLY[a.reply] || ['', $t('Geen antwoord')]
				const inner = [h('span', { class: 'n' }, String(n + 1)), id ? h('span', { class: 'who' }, h('strong', {}, nameOf(p, id)), h('span', { class: 'ttc-under ttc-muted ttc-small' }, under(b, id, cat)), a?.note && h('span', { class: 'ttc-under ttc-small' }, `“${a.note}”`)) : h('span', { class: 'who ttc-muted' }, may ? $t('Speler kiezen') : $t('Vrij')), said && h('span', { class: 'ttc-tag ' + said[0] }, said[1])]
				return h('li', {}, may ? h('button', { type: 'button', class: id ? '' : 'free', onclick: () => choosePlayer(n) }, inner) : h('div', {}, inner))
			})),
			notes.length > 0 && h('ul', { class: 'mo-warn' }, notes.map((t) => h('li', {}, t))),
			left.length > 0 && x.who.length < x.places.length + 1 && h('p', { class: 'ttc-small', style: 'margin-top:8px' }, h('strong', {}, $t('Kan ook spelen: ')), left.map((id) => nameOf(p, id)).join(', ')),
			may && h('div', { class: 'ttc-row', style: 'margin-top:12px' },
				x.places.includes(null) && fixed.length > 0 && btn($t('Aanvullen met de ploeg'), async () => { const l = x.places.slice(), f = fixed.slice(); for (let n = 0; n < l.length && f.length; n++) if (!l[n]) l[n] = f.shift(); const full = l.filter(Boolean).sort(order(b, cat)); await save(full) }),
				x.who.length > 1 && !same(sorted, x.who) && btn($t('Sterkste eerst'), async () => save(sorted)),
				changed && btn(x.told ? $t('Wijziging bekendmaken') : $t('Bekendmaken'), async () => ask($t('Opstelling bekendmaken?'), [h('p', {}, $t`De spelers van ploeg ${x.team.t.data.name} zien dan wie er speelt. Wie nieuw is in de opstelling of er niet meer bij is, krijgt een melding als die meldingen aan heeft staan.`), notes.length > 0 && h('ul', { class: 'mo-warn' }, notes.map((t) => h('li', {}, t)))], [[$t('Bekendmaken'), async () => { await api('POST', `more/lineup/${m.id}/publish`, {}); await refresh(); say($t('De opstelling is bekendgemaakt.')) }, 'primary']]), 'primary')))
	}

	const rides = (p, m) => {
		if (m.data.home) return null
		const all = kids(p, 'ic_ride').filter((r) => r.data.match === m.id), seats = kids(p, 'ic_seat').filter((x) => x.data.match === m.id), drive = all.filter((r) => r.data.kind === 'offer'), want = all.filter((r) => r.data.kind === 'ask')
		return card($t('Vervoer'), null, all.length ? h('ul', { class: 'ttc-present' }, drive.map((r) => { const w = seats.filter((x) => x.data.driver === r.data.player), left = r.data.seats - w.length; return h('li', {}, h('div', { class: 'ttc-present-who' }, h('strong', {}, $t`${nameOf(p, r.data.player)} rijdt`), r.data.note && h('span', { class: 'ttc-under ttc-muted ttc-small' }, r.data.note), h('span', { class: 'ttc-under ttc-small' }, w.length ? $t`Rijden mee: ${w.map((x) => nameOf(p, x.data.player)).join(', ')}` : $t('Nog niemand rijdt mee'))), h('span', { class: 'ttc-tag ' + (left > 0 ? 'ok' : '') }, left > 0 ? $t`${left} vrij` : $t('Vol'))) }), want.map((r) => h('li', {}, h('div', { class: 'ttc-present-who' }, h('strong', {}, nameOf(p, r.data.player)), r.data.note && h('span', { class: 'ttc-under ttc-muted ttc-small' }, r.data.note)), h('span', { class: 'ttc-tag wait' }, $t('Zoekt vervoer'))))) : h('p', { class: 'ttc-muted' }, $t('Nog niets. De spelers geven zelf door wie rijdt en wie wil meerijden.')))
	}

	const wishDialog = (p, b, id, refresh) => {
		const now = b.wish.get(id) || {}, ticks = DAYS.map((d, n) => [n + 1, h('input', { type: 'checkbox', checked: (now.never || '').split(',').includes(String(n + 1)) }), d]), note = h('input', { maxlength: 200, value: now.note || '' })
		ask($t`${nameOf(p, id)}: nooit op`, [h('div', { class: 'ttc-ticks' }, ticks.map(([, el, d]) => h('label', { class: 'inline' }, el, d))), h('label', {}, $t('Bericht'), note)], [[$t('Bewaren'), async () => { await api('POST', `more/wish/${id}`, { days: ticks.filter(([, el]) => el.checked).map(([n]) => n), note: note.value }); await refresh() }, 'primary']])
	}
	const board = (p, refresh) => {
		const b = read(p), open = b.all.filter((x) => x.m.data.date >= today() && x.m.data.score_home === null), weeks = [...new Set(open.map((x) => monday(x.m.data.date)))].sort()
		if (!week || !weeks.includes(week)) week = weeks[0] || null
		const at = weeks.indexOf(week), list = open.filter((x) => monday(x.m.data.date) === week).sort(by((x) => ['men', 'women', 'veterans', 'youth', 'cup', 'leisure'].indexOf(x.team.cat), (x) => x.team.t.data.name, (x) => x.m.data.date))
		const step = (n, text) => btn(text, async () => { week = weeks[at + n]; await refresh() })
		const slots = list.reduce((t, x) => t + x.size, 0), used = list.reduce((t, x) => t + x.who.length, 0), yes = list.reduce((t, x) => t + x.who.filter((id) => x.answers.get(id)?.answer === 'yes').length, 0), todo = list.filter((x) => x.who.length > 0 && !same(x.told, x.who))
		const wishes = kids(p, 'ic_wish').filter((w) => w.data.never && p.names[w.data.player]).sort(by((w) => p.names[w.data.player].last))
		const add = h('select', { 'aria-label': $t('Lid kiezen') }, h('option', { value: '' }, $t('Lid toevoegen…')), options(p).filter(([id]) => !wishes.some((w) => w.data.player === id)).map(([id, n]) => h('option', { value: id }, n)))
		add.addEventListener('change', () => { if (add.value) wishDialog(p, b, add.value, refresh); add.value = '' })
		return [back('ic_team', $t('Competitie')), head($t('Ploegen opstellen'), week ? $t`Week van ${day(week, { day: 'numeric', month: 'long' })}: ${used} van de ${slots} plaatsen ingevuld, ${yes} bevestigd` : null, at > 0 && step(-1, $t('Vorige week')), at >= 0 && at < weeks.length - 1 && step(1, $t('Volgende week')),
			p.write && todo.length > 1 && btn($t`Alles bekendmaken (${todo.length})`, async () => ask($t('Alle opstellingen van deze week bekendmaken?'), [h('p', {}, $t('De spelers van deze ploegen zien dan wie er speelt.')), todo.map((x) => { const n = warnings(b, x).length; return h('p', {}, `${teamName(x.team.t)}, ${pool(x.team.t)}: ${x.who.length} ${x.who.length === 1 ? $t('speler') : $t('spelers')}${n ? `, ${n} ${n === 1 ? $t('opmerking') : 'opmerkingen'}` : ''}`) })], [[$t('Bekendmaken'), async () => { for (const x of todo) await api('POST', `more/lineup/${x.m.id}/publish`, {}); await refresh(); say($t('De opstellingen zijn bekendgemaakt.')) }, 'primary']]), 'primary')),
			list.length ? h('div', { class: 'mo-board' }, list.map((x) => box(p, b, x, refresh, h('a', { href: `#ic_team/m-${x.m.id}` }, `${teamName(x.team.t)}: ${x.m.data.home ? $t('thuis tegen') : 'op'} ${x.m.data.home ? x.m.data.away_team : x.m.data.home_team}`, h('span', { class: 'ttc-under ttc-muted ttc-small' }, [day(x.m.data.date), x.m.data.start_time, pool(x.team.t)].filter(Boolean).join(' · '))))))
				: card($t('Geen wedstrijden'), null, h('p', { class: 'ttc-muted' }, $t('Er staan geen wedstrijden meer op de kalender.'))),
			awayCard(p, refresh),
			(p.write || wishes.length > 0) && child(p, 'ic_wish') && card($t('Nooit op deze dagen'), null, h('p', { class: 'ttc-muted ttc-small' }, $t('Leden kunnen dit ook zelf invullen.')), wishes.length > 0 && h('ul', { class: 'ttc-present' }, wishes.map((w) => h('li', {}, h('div', { class: 'ttc-present-who' }, h('strong', {}, nameOf(p, w.data.player)), h('span', { class: 'ttc-under ttc-muted ttc-small' }, [w.data.never.split(',').map((n) => DAYS[n - 1]).join(', '), w.data.note].filter(Boolean).join(' · '))), p.write && btn($t('Wijzigen'), async () => wishDialog(p, b, w.data.player, refresh))))), p.write && h('div', { style: 'margin-top:12px' }, add)),
			h('p', { class: 'ttc-muted ttc-small' }, $t('Club kijkt na wie dubbel staat en wat in de sterktelijst van de federatie te zien is. Het reglement zelf blijft de baas, bijvoorbeeld bij een dubbele aansluiting.'))]
	}
	return { read, box, board, rides }
}
