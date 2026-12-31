// The club on the dashboard of Nextcloud. What it shows comes from lib/Service/Overview.php; the names in it are only ever set as text.
(() => {
	const h = (tag, cls, ...kids) => {
		const el = document.createElement(tag)
		if (cls) el.className = cls
		el.append(...kids.filter((k) => k !== null && k !== undefined && k !== ''))
		return el
	}
	const link = (to, cls, ...kids) => { const a = h('a', cls, ...kids); a.href = OC.generateUrl('/apps/ttcclub/') + (to ? '#' + to : ''); return a }
	const MONTH = /(?<=\b\d{1,2} )(jan|feb|mrt|apr|mei|jun|jul|aug|sep|okt|nov|dec)\b/g
	const small = (text) => text ? h('span', 'ttcw-small', $tx(text).replace(MONTH, (m) => $t(m))) : null
	const list = (title, lines) => h('section', '', h('h3', '', title), h('ul', '', ...lines.map((l) => h('li', '', l))))
	const draw = (box, { facts, todo, count, soon }) => box.replaceChildren(...[
		facts.length ? h('div', 'ttcw-facts', ...facts.map((f) => link(f.to, '', h('span', '', $tx(f.label)), h('strong', '', f.big), small(f.small)))) : null,
		soon.length ? list($t('Binnenkort'), soon.map((s) => link(s.to, '', h('span', 'ttcw-day', s.day ? h('b', '', s.day) : null, $t(s.month), s.year ? h('span', 'ttcw-year', s.year) : null), h('span', 'ttcw-text', h('strong', '', s.text), small(s.small))))) : null,
		todo.length ? list(count > todo.length ? $t`Te doen (${count})` : $t('Te doen'), todo.map((t) => link(t.to, 'ttcw-todo', h('span', 'ttcw-text', h('strong', '', t.to === 'board_action' ? t.text : $tx(t.text)), small(t.small?.startsWith('tegen ') ? $t` tegen ${t.small.slice(6)}`.trim() : t.small)), t.late ? h('span', 'ttcw-late', $t('Te laat')) : null))) : null,
		!soon.length && !todo.length ? h('p', 'ttcw-small', $t('Er staat nu niets gepland of te doen.')) : null,
	].filter(Boolean), link('', 'ttcw-more', $t('Naar Club')))
	const start = async (el) => {
		const box = h('div', 'ttcw', h('p', 'ttcw-small', $t('Laden…')))
		el.replaceChildren(box)
		try {
			const r = await fetch(OC.generateUrl('/apps/ttcclub/api/widget'), { headers: { requesttoken: OC.requestToken } })
			if (!r.ok) throw new Error(String(r.status))
			draw(box, await r.json())
		} catch {
			box.replaceChildren(h('p', 'ttcw-small', $t('De clubgegevens konden niet geladen worden.')), link('', 'ttcw-more', $t('Naar Club')))
		}
	}
	document.addEventListener('DOMContentLoaded', () => OCA.Dashboard?.register('ttcclub', start))
})()
