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
	/** What stands in the widget. */
	const body = (d, to) => {
		const bare = !d.rows.length && !d.bars.length && !d.facts.length
		return [
			d.facts.length ? h('dl', 'ttcw-big', ...d.facts.map((f) => h('div', '', h('dt', '', $tx(f.label)), h('dd', '', f.big), small(f.small)))) : null,
			d.note && d.bars.length ? h('p', 'ttcw-small', $tx(d.note)) : null,
			d.bars.length ? h('ul', 'ttcw-bars', ...d.bars.map(bar)) : null,
			d.rows.length ? h('ul', 'ttcw-rows', ...d.rows.map(row)) : null,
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
