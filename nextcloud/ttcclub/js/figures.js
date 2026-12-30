/* The figures of a player: games, sets, per ranking, per season and against one opponent. For the Club app and for the page of members alike. See Figures.php. */
window.ttcFigures = (h) => {
	'use strict'
	const day = (d) => new Intl.DateTimeFormat('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
	const pct = (won, played) => played ? `${Math.round(100 * won / played)}%` : '–'
	/** A stands first, NG last. A lower number is a stronger player. */
	const rank = (r) => { const x = /^([A-E])(\d*)$/.exec((r || '').trim().toUpperCase()); return x ? 'ABCDE'.indexOf(x[1]) * 100 + Number(x[2] || 0) : /^N/i.test(r || '') ? 900 : null }
	const count = (list) => ({ played: list.length, won: list.filter((g) => g.won).length })
	const points = (g) => (g.sets || '').split(',').filter(Boolean).map((s) => s.split('-').map(Number))
	const group = (list, key) => { const m = new Map(); for (const g of list) { const k = key(g); if (k !== null) m.set(k, [...(m.get(k) || []), g]) } return m }

	const compute = (games, rankings) => {
		const known = games.filter((g) => g.sets_for !== null && g.sets_against !== null), sets = games.flatMap(points)
		const own = (g) => rank(rankings.get(g.season)), rel = (g) => { const a = own(g), b = rank(g.ranking); return a === null || b === null ? null : b < a ? 'up' : b > a ? 'down' : 'same' }
		const relation = group(games, rel), scores = group(known, (g) => `${g.sets_for}-${g.sets_against}`)
		return { ...count(games), setsWon: known.reduce((n, g) => n + g.sets_for, 0), setsLost: known.reduce((n, g) => n + g.sets_against, 0),
			deciding: count(known.filter((g) => g.sets_for + g.sets_against >= 3 && Math.abs(g.sets_for - g.sets_against) === 1)),
			close: { played: sets.filter(([a, b]) => Math.abs(a - b) === 2 && Math.max(a, b) >= 11).length, won: sets.filter(([a, b]) => a - b === 2 && a >= 11).length }, detailed: games.filter((g) => g.sets).length,
			relation: [['up', 'Sterker'], ['same', 'Even sterk'], ['down', 'Minder sterk']].map(([k, text]) => ({ text, ...count(relation.get(k) || []) })).filter((x) => x.played),
			rankings: [...group(games, (g) => g.ranking || 'Onbekend')].map(([text, list]) => ({ text, at: rank(text) ?? 999, ...count(list) })).sort((a, b) => a.at - b.at),
			scores: [...scores].map(([text, list]) => ({ text, n: list.length, won: list[0].won })).sort((a, b) => { const [x, y] = [a.text, b.text].map((t) => t.split('-').map(Number)); return (y[0] - y[1]) - (x[0] - x[1]) || y[0] - x[0] }),
			place: [['Thuis', 1], ['Op verplaatsing', 0]].map(([text, v]) => ({ text, ...count(games.filter((g) => g.kind === 'C' && g.home === v)) })).filter((x) => x.played),
			best: games.filter((g) => g.won && rank(g.ranking) !== null).sort((a, b) => rank(a.ranking) - rank(b.ranking) || b.day.localeCompare(a.day)).slice(0, 5) }
	}
	/** Everyone met, by number at the federation. */
	const opponents = (games) => [...group(games, (g) => g.opponent || g.name)].map(([id, list]) => ({ id, name: list[0].name || 'Onbekend', ranking: list[0].ranking, club: list[0].club, last: list[0].day, games: list, ...count(list) })).sort((a, b) => b.played - a.played || b.last.localeCompare(a.last))

	const score = (g) => h('span', { class: 'fi-score ' + (g.won ? 'won' : 'lost') }, h('span', { class: 'fi-hide' }, g.won ? 'Gewonnen ' : 'Verloren '), g.sets_for === null ? (g.won ? 'W' : 'V') : `${g.sets_for}-${g.sets_against}`)
	const line = (g, open) => h('li', {}, h('div', { class: 'fi-text' }, h(open ? 'button' : 'strong', open ? { type: 'button', class: 'fi-name', onclick: open } : {}, g.name || 'Onbekend', g.ranking && ` (${g.ranking})`),
		h('span', {}, [day(g.day), g.kind === 'T' ? g.label || 'Tornooi' : ['Interclub', g.home === 1 ? 'thuis' : g.home === 0 ? 'uit' : null].filter(Boolean).join(' '), g.club].filter(Boolean).join(' · ')), g.sets && h('span', { class: 'fi-sets' }, g.sets.split(',').join('  '))), score(g))
	const bars = (list, head) => h('table', { class: 'fi-bars' }, h('thead', {}, h('tr', {}, h('th', {}, head), h('th', {}, h('span', { class: 'fi-hide' }, 'Aandeel gewonnen')), h('th', {}, 'Gewonnen'))), h('tbody', {}, list.map((x) => h('tr', { title: `${x.text}: ${x.won} van ${x.played} gewonnen, ${pct(x.won, x.played)}` }, h('th', { scope: 'row' }, x.text),
		h('td', { class: 'fi-bar', 'aria-hidden': 'true' }, h('span', {}, h('i', { style: `width:${100 * x.won / x.played}%` }))), h('td', {}, `${x.won} van ${x.played}`)))))
	const tile = (text, big, under) => h('div', {}, h('span', {}, text), h('strong', {}, big), under && h('small', {}, under))

	const curve = (list) => {
		if (list.length < 2) return null
		const v = list.map((p) => p.points), lo = Math.min(...v), hi = Math.max(...v), at = list.map((p) => Date.parse(p.date)), W = 600, H = 110, NS = 'http://www.w3.org/2000/svg'
		const xy = v.map((y, n) => [8 + (at[n] - at[0]) / (at[at.length - 1] - at[0] || 1) * (W - 16), H - 10 - (y - lo) / (hi - lo || 1) * (H - 20)])
		const el = (tag, o, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, x] of Object.entries(o)) e.setAttribute(k, x); e.append(...kids); return e }
		return h('figure', { class: 'fi-curve' }, el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Van ${v[0]} naar ${v[v.length - 1]} punten` }, el('polyline', { points: xy.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ') }),
			...xy.map(([x, y], n) => { const t = document.createElementNS(NS, 'title'); t.textContent = `${day(list[n].date)}: ${v[n]} punten`; return el('g', {}, el('circle', { cx: x, cy: y, r: 14, class: 'hit' }), (n === 0 || n === v.length - 1 || v.length < 12) && el('circle', { cx: x, cy: y, r: 4 }) || '', t) })),
		h('figcaption', {}, h('span', {}, `${day(list[0].date)}: ${v[0]}`), h('span', {}, `${day(list[list.length - 1].date)}: ${v[v.length - 1]}`)))
	}
	/** All games against one opponent. */
	const versus = (o) => h('div', { class: 'fi' }, h('p', { class: 'fi-duel' }, h('strong', {}, String(o.won)), h('span', {}, 'gewonnen'), h('strong', {}, String(o.played - o.won)), h('span', {}, 'verloren')), h('ul', { class: 'fi-list' }, o.games.map((g) => line(g))))

	/** d = the answer for one player; card(title, ...what) makes a block; look(title, body) opens a window. */
	const view = (d, card, look) => {
		const box = h('div', { class: 'fi' })
		if (!d.number) return h('div', { class: 'fi' }, card('Nog geen cijfers', h('p', {}, 'Er staat geen federatienummer op de ledenfiche. Zonder dat nummer kunnen de partijen niet opgehaald worden.')))
		if (!d.games.length) return h('div', { class: 'fi' }, d.points.length > 1 && card('Punten', curve(d.points)), card('Nog geen partijen', h('p', {}, 'Bij de federatie staan nog geen partijen, of ze zijn nog niet opgehaald. Dat gebeurt vanzelf.')))
		const rankings = new Map(d.seasons.map((s) => [s.nr, s.nr === d.now ? d.ranking || s.ranking : s.ranking])), played = d.seasons.filter((s) => d.games.some((g) => g.season === s.nr)), all = opponents(d.games)
		const season = h('select', { 'aria-label': 'Seizoen' }, h('option', { value: '' }, 'Alle seizoenen'), played.map((s) => h('option', { value: String(s.nr) }, s.name)))
		const kind = h('select', { 'aria-label': 'Soort' }, [['', 'Alle partijen'], ['C', 'Interclub'], ['T', 'Tornooien']].map(([v, t]) => h('option', { value: v }, t)))
		season.value = String(played[0].nr)
		const duel = (g) => look(`Tegen ${g.name || 'onbekend'}`, versus(all.find((o) => o.id === (g.opponent || g.name))))
		const out = h('div', { class: 'fi-out' })
		// Duels count every season together, whatever is chosen above.
		const find = h('input', { type: 'search', placeholder: 'Zoek een tegenstander', 'aria-label': 'Zoek een tegenstander' }), met = h('ul', { class: 'fi-list' }), rows = all
		const search = () => { const q = find.value.trim().toLowerCase(), hit = rows.filter((o) => `${o.name} ${o.club || ''}`.toLowerCase().includes(q)); met.replaceChildren(...hit.slice(0, q ? 30 : 10).map((o) => h('li', {}, h('div', { class: 'fi-text' }, h('button', { type: 'button', class: 'fi-name', onclick: () => duel(o.games[0]) }, o.name, o.ranking && ` (${o.ranking})`), h('span', {}, [o.club, `laatst op ${day(o.last)}`].filter(Boolean).join(' · '))), h('span', { class: 'fi-balance' }, `${o.won}–${o.played - o.won}`))), ...(hit.length ? [] : [h('li', {}, 'Niemand gevonden.')])) }
		find.addEventListener('input', search); search()
		const fill = () => {
			const list = d.games.filter((g) => (!season.value || g.season === Number(season.value)) && (!kind.value || g.kind === kind.value)), s = compute(list, rankings)
			if (!list.length) return out.replaceChildren(card('Geen partijen', h('p', {}, 'Er zijn geen partijen met deze keuze.')))
			let shown = 10
			const games = h('ul', { class: 'fi-list' }), more = h('button', { type: 'button', onclick: () => { shown += 40; part() } }, 'Meer tonen'), part = () => { games.replaceChildren(...list.slice(0, shown).map((g) => line(g, () => duel(g)))); more.hidden = shown >= list.length }
			part()
			out.replaceChildren(...[
				h('div', { class: 'fi-tiles' }, tile('Gewonnen', pct(s.won, s.played), `${s.won} van ${s.played} partijen`), tile('Sets', `${s.setsWon}–${s.setsLost}`, `${pct(s.setsWon, s.setsWon + s.setsLost)} gewonnen`), s.deciding.played > 0 && tile('Beslissende set', pct(s.deciding.won, s.deciding.played), `${s.deciding.won} van ${s.deciding.played} gewonnen`),
					s.close.played > 0 && tile('Nipte sets', pct(s.close.won, s.close.played), `${s.close.won} van ${s.close.played} met 2 punten verschil`)),
				h('div', { class: 'fi-cols' },
					card('Laatste partijen', games, more),
					card('Per klassement van de tegenstander', bars(s.rankings, 'Klassement')),
					(s.relation.length > 0 || s.place.length > 0) && card('Tegen wie en waar', s.relation.length > 0 && bars(s.relation, 'Tegenstander'), s.place.length > 0 && bars(s.place, 'Interclub')),
					card('Uitslagen in sets', h('ul', { class: 'fi-scores' }, s.scores.map((x) => h('li', {}, h('span', { class: 'fi-score ' + (x.won ? 'won' : 'lost') }, x.text), ` ${x.n} keer`)))),
					s.best.length > 0 && card('Beste overwinningen', h('ul', { class: 'fi-list' }, s.best.map((g) => line(g, () => duel(g))))))].filter(Boolean))
		}
		season.addEventListener('change', fill); kind.addEventListener('change', fill); fill()
		box.append(h('div', { class: 'fi-choose' }, season, kind), out, h('div', { class: 'fi-cols' }, card(`Onderlinge duels (${rows.length} tegenstanders)`, h('p', { class: 'fi-note' }, 'Over alle seizoenen heen, interclub en tornooien samen.'), find, met), d.points.length > 1 && card('Punten bij de federatie', curve(d.points)),
			card('Per seizoen', h('table', { class: 'fi-seasons' }, h('thead', {}, h('tr', {}, ['Seizoen', 'Klassement', 'Partijen', 'Gewonnen'].map((t) => h('th', {}, t)))), h('tbody', {}, played.map((s) => { const c = count(d.games.filter((g) => g.season === s.nr)); return h('tr', {}, h('td', {}, s.name), h('td', {}, rankings.get(s.nr) || '–'), h('td', {}, String(c.played)), h('td', {}, pct(c.won, c.played))) }))))) || '')
		for (const x of [...box.querySelectorAll('.fi-cols')]) if (!x.children.length) x.remove()
		return box
	}
	return { view, compute, opponents, rank, pct, day }
}
