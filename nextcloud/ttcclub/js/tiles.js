/* One widget of the club, as Tiles.php gives it: big figures, lines and bars. Used on the dashboard of Nextcloud and in this app.
   Names and titles in it are only ever set as text; what someone typed ("own") is not translated. */
window.ttcTiles = (() => {
	'use strict'
	const h = (tag, cls, ...kids) => {
		const el = document.createElement(tag)
		if (cls) el.className = cls
		el.append(...kids.filter((k) => k !== null && k !== undefined && k !== '' && k !== false))
		return el
	}
	const link = (to, cls, ...kids) => { const a = h('a', cls, ...kids); a.href = OC.generateUrl('/apps/ttcclub/') + (to ? '#' + to : ''); return a }
	const month = (m) => $t(m), small = (text) => text ? h('span', 'ttcw-small', $tx(text).replace(/(?<=\b\d{1,2} )(jan|feb|mrt|apr|mei|jun|jul|aug|sep|okt|nov|dec)\b/g, month)) : null
	const say = (x) => x.own ? x.text : $tx(x.text)
	const row = (r) => h('li', '', link(r.to, '', r.month ? h('span', 'ttcw-day', r.day ? h('b', '', r.day) : null, month(r.month), r.year ? h('span', 'ttcw-year', r.year) : null) : null,
		h('span', 'ttcw-text', h('strong', '', say(r)), small(r.small)), r.value ? h('span', 'ttcw-value', $tx(r.value)) : null, r.late ? h('span', 'ttcw-late', $tx(r.late)) : null))
	const bar = (b) => { const line = h('i', ''); line.style.width = Math.max(0, Math.min(100, b.share)) + '%'; return h('li', '', h('span', '', say(b)), h('b', '', $tx(b.value)), h('div', 'ttcw-line', line)) }
	const STATES = { told: $t('Bekend'), draft: $t('Concept'), none: $t('Nog leeg') }, SAID = { yes: ['✓', $t('bevestigd')], no: ['✕', $t('kan niet')] }
	const place = (p, n) => h('li', p ? 'ttcw-p-' + (p.said || 'wait') : 'ttcw-p-open', h('b', '', String(n + 1)), h('span', '', p ? p.name || $t('Onbekend') : $t('Nog vrij')), p?.said ? (() => { const s = h('i', '', SAID[p.said][0]); s.setAttribute('role', 'img'); s.setAttribute('aria-label', SAID[p.said][1]); return s })() : null)
	const CAN = [['yes', '✓', $t('Kan spelen')], ['maybe', '?', $t('Misschien')], ['no', '✕', $t('Kan niet')], ['none', '–', $t('Nog geen antwoord')]]
	const can = (c) => { const l = CAN.filter(([k]) => c[k].length); return l.length ? h('ul', 'ttcw-can', ...l.map(([k, sign, text]) => { const i = h('i', '', sign); i.setAttribute('aria-hidden', 'true'); return h('li', 'ttcw-can-' + k, i, h('span', '', h('b', '', `${text} (${c[k].length})`), ' ' + c[k].join(', '))) })) : null }
	/** A match with who plays: the letter of the team, the match, whether the players know it, and the places. */
	const team = (x) => h('li', '', link(x.to, '', h('span', 'ttcw-letter', x.name), h('span', 'ttcw-text', h('strong', '', $t`Tegen ${x.against}`), small(x.small)), h('span', 'ttcw-state ttcw-state-' + x.state, STATES[x.state])), x.state === 'none' ? null : h('ol', 'ttcw-places', ...x.places.map(place)), can(x.can))
	/** What stands in the widget. */
	const body = (d, to) => {
		const bare = !d.rows.length && !d.bars.length && !d.facts.length && !d.teams?.length
		return [
			d.facts.length ? h('dl', 'ttcw-big', ...d.facts.map((f) => h('div', '', h('dt', '', $tx(f.label)), h('dd', '', f.big), small(f.small)))) : null,
			d.note && d.bars.length ? h('p', 'ttcw-small', $tx(d.note)) : null,
			d.bars.length ? h('ul', 'ttcw-bars', ...d.bars.map(bar)) : null,
			d.rows.length ? h('ul', 'ttcw-rows', ...d.rows.map(row)) : null,
			d.teams?.length ? h('ul', 'ttcw-teams', ...d.teams.map(team)) : null,
			d.more > 0 ? link(to, 'ttcw-rest', $t`En nog ${d.more}`) : null,
			bare ? h('p', 'ttcw-small', $tx(d.empty)) : null,
		].filter(Boolean)
	}
	const get = async (ids) => {
		const r = await fetch(OC.generateUrl('/apps/ttcclub/api/tiles') + '?ids=' + ids.join(','), { headers: { requesttoken: OC.requestToken } })
		if (!r.ok) throw new Error($t('De clubgegevens konden niet geladen worden.'))
		return r.json()
	}
	return { h, link, small, month, body, get }
})()
