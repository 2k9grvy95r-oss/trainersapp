/* Counting a match at the table, for the Club app and for the page of members alike. No build step. */
window.ttcScore = (h, sendIt) => {
	'use strict'
	// Same rule as Sport::score: w = a point for us, l = for the other; a set goes to 11 with 2 ahead.
	const count = (points, best) => {
		const sets = [], won = [0, 0], need = Math.floor(best / 2) + 1
		let now = [0, 0]
		for (const c of points) {
			if (Math.max(...won) === need) break
			now[c === 'w' ? 0 : 1]++
			if (Math.max(...now) >= 11 && Math.abs(now[0] - now[1]) >= 2) { sets.push(now); won[now[0] > now[1] ? 0 : 1]++; now = [0, 0] }
		}
		return { sets, won, now, done: Math.max(...won) === need }
	}
	/** The team score so far, the home team first: what the federation says, else the games that are finished here. While the match goes on, the one that is furthest. */
	const total = (m) => {
		if (m.score && m.final) return m.score
		const t = [0, 0]
		for (const g of m.games) { const s = count(g.points, g.best); if (s.done) t[s.won[0] > s.won[1] ? 0 : 1]++ }
		return m.score && m.score[0] + m.score[1] >= t[0] + t[1] ? m.score : m.home ? t : t.reverse()
	}
	/** Where that score comes from. */
	const source = (m) => m.score && m.final ? $t('Uitslag bij de federatie.') : m.score && total(m) === m.score ? $t('Tussenstand bij de federatie.') : m.games.length ? $t('Stand volgens de partijen die hier geteld zijn.') : $t`Begint om ${m.start || '–'}. Nog geen stand.`
	const pair = (a) => a.join('-')
	const line = (g, open) => {
		const s = count(g.points, g.best)
		return h('li', { class: 'sc-game' + (s.done ? ' done' : '') },
			h('div', { class: 'sc-names' }, h('strong', {}, `${g.number}. ${g.ours}`), h('span', {}, $t`tegen ${g.theirs || $t('tegenstander')}`), s.sets.length > 0 && h('span', { class: 'sc-sets' }, s.sets.map(pair).join('  '))),
			h('div', { class: 'sc-now' }, h('b', {}, pair(s.won)), h('span', {}, s.done ? (s.won[0] > s.won[1] ? $t('gewonnen') : $t('verloren')) : pair(s.now))), open && open(g))
	}

	/**
	 * The two big buttons. Taps count at once on this phone; what was tapped goes to the club together as soon as there is a
	 * connection, so a tap is never lost and never counted twice.
	 */
	const counter = (matchId, g) => {
		let mine = g.points, theirs = g.isNew ? null : g.points // what the club has
		let busy = false, note = '', timer = null, gone = false
		const box = h('div', { class: 'sc-counter' })
		const push = async () => {
			if (busy || mine === theirs || gone) return
			busy = true
			const points = mine
			try {
				await sendIt({ match: matchId, number: g.number, was: theirs, points, ours: g.ours, theirs: g.theirs || '', best: g.best })
				theirs = points
				note = ''
			} catch (e) {
				if (e.status === 409) { note = e.message; gone = true; e.latest?.() } else { note = $t('Geen verbinding. De punten blijven hier staan en worden straks verstuurd.'); clearTimeout(timer); timer = setTimeout(push, 3000) }
			}
			busy = false
			draw()
			if (!note) push()
		}
		const tap = (points) => { if (gone) return; mine = points; draw(); push() }
		const draw = () => {
			const s = count(mine, g.best)
			const side = (n, name, letter) => h('button', { type: 'button', class: 'sc-side' + (n ? ' them' : ''), disabled: s.done || gone, 'aria-label': $t`Punt voor ${name}`, onclick: () => tap(mine + letter) }, h('span', {}, name), h('b', {}, String(s.now[n])), h('span', {}, `${s.won[n]} ${s.won[n] === 1 ? $t('set') : 'sets'}`))
			box.replaceChildren(
				h('div', { class: 'sc-sides' }, side(0, g.ours, 'w'), side(1, g.theirs || $t('Tegenstander'), 'l')),
				h('p', { class: 'sc-sets', role: 'status' }, s.done ? $t`${s.won[0] > s.won[1] ? g.ours : g.theirs || $t('De tegenstander')} wint met ${pair(s.won[0] > s.won[1] ? s.won : s.won.slice().reverse())}.` : s.sets.length ? $t('Sets: ') + s.sets.map(pair).join('  ') : $t('Tik op de speler die het punt wint.')),
				h('p', { class: 'sc-note', role: 'alert' }, note),
				h('button', { type: 'button', class: 'sc-undo', disabled: !mine || gone, onclick: () => tap(mine.slice(0, -1)) }, $t('Laatste punt terugnemen')))
		}
		draw()
		if (g.isNew) push()
		return box
	}
	return { count, total, source, line, counter }
}
