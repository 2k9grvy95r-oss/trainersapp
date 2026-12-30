/* How a tournament of the club looks: groups with their table, and the knockout. For the Club app and for the page of members alike. */
window.ttcTour = (h) => {
	'use strict'
	const names = (n) => ({ 1: 'Finale', 2: 'Halve finales', 4: 'Kwartfinales', 8: 'Achtste finales' })[n] || `Ronde met ${n * 2} spelers`
	/** pick(match) = what happens on a tap, or null when that match cannot be tapped. */
	const game = (m, pick) => {
		const f = m.ready && pick?.(m), done = m.sa !== null, side = (n, me, other) => h('span', { class: done && me > other ? 'win' : null }, h('span', {}, n || (m.bye ? 'Vrij' : 'Nog niet bekend')), done && h('b', {}, String(me)))
		return h(f ? 'button' : 'div', { class: 'to-game' + (m.mine ? ' mine' : ''), ...(f ? { type: 'button', onclick: f, 'aria-label': `${m.a} tegen ${m.b}${done ? `, ${m.sa}-${m.sb}` : ', uitslag ingeven'}` } : {}) }, side(m.a, m.sa, m.sb), side(m.b, m.sb, m.sa), f && !done && h('small', {}, 'Uitslag ingeven'))
	}
	const group = (g, pick, out) => h('div', { class: 'to-group' }, h('h4', {}, `Poule ${g.n}`),
		h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Speler'), h('th', { class: 'num' }, 'Gesp.'), h('th', { class: 'num' }, 'Gew.'), h('th', { class: 'num' }, 'Sets'))),
			h('tbody', {}, g.rows.map((r, n) => h('tr', {}, h('td', {}, String(n + 1)), h('td', {}, out && !r.out ? h('button', { type: 'button', class: 'to-name', onclick: () => out(r) }, r.name) : r.name, r.ranking && h('small', {}, ` ${r.ranking}`), r.out && h('small', {}, ' gaf op')), h('td', { class: 'num' }, String(r.played)), h('td', { class: 'num' }, String(r.won)), h('td', { class: 'num' }, `${r.for}-${r.against}`))))),
		h('details', { open: g.matches.some((m) => m.sa === null && m.mine) || (!!out && g.matches.some((m) => m.sa === null)) }, h('summary', {}, `Wedstrijden (${g.matches.filter((m) => m.sa !== null).length} van ${g.matches.length} gespeeld)`), h('div', { class: 'to-games' }, g.matches.map((m) => game(m, pick)))))
	const knockout = (rounds, pick) => h('div', { class: 'to-rounds' }, rounds.map((r) => h('div', { class: 'to-round' }, h('h4', {}, names(r.length)), r.filter((m) => !m.bye).map((m) => game(m, pick)), r.every((m) => m.bye) && h('p', {}, 'Iedereen is vrij.'))))
	const view = (t, pick, out) => [t.champion && h('p', { class: 'to-champion' }, h('span', {}, 'Winnaar'), h('strong', {}, t.champion)), t.rounds.length > 0 && knockout(t.rounds, pick), t.groups.length > 0 && h('div', { class: 'to-groups' }, t.groups.map((g) => group(g, pick, out)))]
	/** The result of a match: who wins has more than half of the sets. value() gives [sa, sb]. */
	const result = (a, b, best, was = null) => {
		const need = Math.floor(best / 2) + 1, options = []
		for (let n = 0; n < need; n++) options.push([need, n])
		const list = [...options, ...options.map(([x, y]) => [y, x]).reverse()], s = h('select', { 'aria-label': 'Uitslag' }, h('option', { value: '' }, 'Kies de uitslag'), h('optgroup', { label: `${a} wint` }, options.map(([x, y]) => h('option', { value: `${x}-${y}` }, `${x}-${y}`))), h('optgroup', { label: `${b} wint` }, options.map(([x, y]) => h('option', { value: `${y}-${x}` }, `${y}-${x}`))))
		s.value = was && list.some(([x, y]) => x === was[0] && y === was[1]) ? was.join('-') : ''
		return { el: h('label', {}, `${a} – ${b}`, s), value: () => { if (!s.value) throw new Error('Kies de uitslag.'); return s.value.split('-').map(Number) } }
	}
	return { view, result }
}
