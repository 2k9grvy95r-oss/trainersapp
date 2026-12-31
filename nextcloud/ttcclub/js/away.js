/* When a member is not there: the days, what it is about, and the days in it on which they can come. For the Club app and for the page of members alike. See Away.php. */
window.ttcAway = (h) => {
	'use strict'
	const KINDS = [['match', $t('Wedstrijd')], ['training', $t('Training')]] // a new kind is a line here and one in Away.php
	const fmt = (d, o) => new Intl.DateTimeFormat($loc, { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
	const short = (d) => fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })
	const next = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)
	const covers = (a, d, kind) => a.from <= d && d <= a.until && a.for.includes(kind) && !a.except.includes(d)
	const find = (list, player, d, kind) => (list || []).find((a) => a.player === player && covers(a, d, kind)) || null
	const days = (a) => a.from === a.until ? fmt(a.from, { weekday: 'long', day: 'numeric', month: 'long' }) : $t`${short(a.from)} tot en met ${short(a.until)}`
	const what = (a) => KINDS.filter(([k]) => a.for.includes(k)).map(([, t], n) => n ? t.toLowerCase() : t).join($t(' en '))
	const text = (a) => [what(a), a.except.length > 0 && $t`Wel op ${a.except.map(short).join(', ')}`, a.note].filter(Boolean)
	const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' }).format(new Date())
	/** The form. value() gives what was filled in, or says what is missing. */
	const form = (a = null) => {
		const from = h('input', { type: 'date', required: true, value: a?.from || today() }), until = h('input', { type: 'date', value: a?.until || a?.from || '' }), note = h('input', { maxlength: 200, value: a?.note || '' })
		const kinds = KINDS.map(([k, t]) => [k, h('input', { type: 'checkbox', checked: !a || a.for.includes(k) }), t]), free = new Set(a?.except || []), box = h('div', { class: 'aw-free' })
		const end = () => until.value || from.value
		const fill = () => {
			const list = []
			for (let d = from.value; d && d <= end() && list.length < 63; d = next(d)) list.push(d)
			for (const d of [...free]) if (d < from.value || d > end()) free.delete(d)
			box.hidden = list.length < 2
			const pick = (d) => { const b = h('button', { type: 'button', 'aria-pressed': String(free.has(d)), onclick: () => { free.has(d) ? free.delete(d) : free.add(d); b.setAttribute('aria-pressed', String(free.has(d))) } }, short(d)); return b }
			box.replaceChildren(h('strong', {}, $t('Op deze dagen kan ik toch wel')), h('div', {}, list.length > 62 ? h('p', {}, $t('Voor losse dagen maak je de periode korter dan twee maanden.')) : list.map(pick)))
		}
		from.addEventListener('change', () => { if (until.value && until.value < from.value) until.value = from.value; fill() }); until.addEventListener('change', fill); fill()
		return { el: h('div', { class: 'aw' }, h('div', { class: 'aw-dates' }, h('label', {}, $t('Van'), from), h('label', {}, $t('Tot en met'), until)), h('p', { class: 'aw-hint' }, $t('Eén dag? Laat “Tot en met” leeg.')),
			h('fieldset', {}, h('legend', {}, $t('Ik ben er niet voor')), kinds.map(([, i, t]) => h('label', { class: 'aw-kind' }, i, t))), box, h('label', {}, $t('Bericht (mag leeg blijven)'), note)),
		value: () => {
			if (!from.value) throw new Error($t('Kies de eerste dag.'))
			const f = kinds.filter(([, i]) => i.checked).map(([k]) => k)
			if (!f.length) throw new Error($t('Vink Wedstrijd of Training aan, of allebei.'))
			return { from: from.value, until: end(), for: f, except: [...free], note: note.value.trim() }
		} }
	}
	return { find, days, text, form }
}
