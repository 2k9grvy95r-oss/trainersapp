/* The trainer in the app of the members: the own groups, and who is there. See Coach.php: more than this the server does not give. */
window.ttcMineTrainer = (k) => {
	'use strict'
	const { h, api, btn, say, sheet, card, row, date, day, big, full, draw, extra } = k
	let d = null, open = null // the training that is shown
	const run = window.ttcRun({ h, drawing: (n) => `${document.body.dataset.base}/api/trainer/drawing/${encodeURIComponent(n)}?v=1` }), programs = {}
	/** What was prepared in Club, and the clock to give it. */
	const program = (t) => {
		if (!t.prepared && !programs[t.id]?.length) return t.day >= d.today && card($t('Voorbereiding'), h('p', {}, $t('Deze training is nog niet voorbereid.')))
		const b = programs[t.id]
		if (typeof b === 'string') return card($t('Voorbereiding'), h('p', {}, b))
		if (!b) return card($t('Voorbereiding'), h('p', {}, $t('Laden…')))
		return b.length > 0 && card($t('Voorbereiding'), btn(run.busy(t.id) ? $t('Terug naar de chrono') : $t('Training starten met chrono'), async () => run.open(t.id, group(t.group).name, b, draw), { class: 'main wide' }), run.plan(b, t.start))
	}
	const fetchProgram = async (id) => { try { programs[id] = (await api('GET', 'trainer/program/' + id)).blocks } catch (e) { programs[id] = e.message } if (open === id) draw() }
	const STATUS = { present: [$t('Aanwezig'), ''], late: [$t('Te laat'), 'wait2'], excused: [$t('Verwittigd'), 'wait2'], absent: [$t('Afwezig'), 'off'] }
	const put = async (path, body, text) => { d = await api('POST', 'trainer/' + path, body); draw(); if (text) say(text) }
	const group = (id) => d.groups.find((g) => g.id === id)
	const name = (id) => d.names[id] || $t('Speler')
	const hours = (t) => [t.end ? $t`${t.start} tot ${t.end}` : t.start, t.location].filter(Boolean).join(', ')
	const past = (t) => t.day <= d.today
	const left = (t) => t.players.filter((p) => !p.status).length
	const line = (t) => {
		const yes = t.players.filter((p) => p.reply === 'yes').length, no = t.players.filter((p) => p.reply === 'no').length
		return row(date(t.day), group(t.group).name, [hours(t), t.cancelled ? null : t.players.some((p) => p.status) ? $t`${t.players.filter((p) => ['present', 'late'].includes(p.status)).length} van ${t.players.length} aanwezig` : [yes && (yes === 1 ? $t('1 komt') : $t`${yes} komen`), no && $t`${no} afgemeld`].filter(Boolean).join(', ')],
			t.cancelled ? h('span', { class: 'tag off' }, $t('Gaat niet door')) : t.day <= d.today && t.players.length > 0 && left(t) === t.players.length ? h('span', { class: 'tag wait2' }, $t('Invullen')) : null, () => { open = t.id; fetchProgram(t.id); history.pushState({ under: true }, ''); draw(); scrollTo(0, 0) })
	}
	const tick = (t, p) => {
		const save = (s) => put('presence', { training: t.id, status: { [p.id]: s } })
		const other = () => sheet(name(p.id), null, (close) => h('div', { class: 'say-list' }, Object.entries(STATUS).map(([v, [text]]) => btn(text, async () => { await save(v); close() }, { class: 'wide', 'aria-pressed': String(p.status === v) })), p.status && btn($t('Leegmaken'), async () => { await save(null); close() }, { class: 'wide' })))
		if (p.status) return h('button', { type: 'button', class: `tag given ${STATUS[p.status][1]}`, 'aria-label': $t`${name(p.id)}: ${STATUS[p.status][0]}, wijzigen`, onclick: other }, STATUS[p.status][0])
		return h('div', { class: 'quick' }, btn('✓', async () => save('present'), { class: 'yes', 'aria-label': $t`${name(p.id)}: aanwezig` }), h('button', { type: 'button', class: 'no', 'aria-label': $t`${name(p.id)}: niet aanwezig of te laat`, onclick: other }, '✕'))
	}
	const text = (t, key, title, about) => { const f = h('textarea', { rows: 7, maxlength: 4000, value: t[key] || '' }); sheet(title, [h('p', { class: 'small' }, about), h('label', {}, $t('Tekst'), f)], (close) => btn($t('Bewaren'), async () => { await put('training', { training: t.id, [key]: f.value }, $t('Bewaard.')); close() }, { class: 'main wide' })) }
	const training = (t) => {
		const can = past(t) && !t.cancelled
		return [
			t.cancelled && card(null, h('p', {}, h('strong', {}, $t('Deze training gaat niet door.'))), t.day >= d.today && btn($t('Toch laten doorgaan'), async () => put('training', { training: t.id, cancelled: false }, $t('De training gaat door.')))),
			!t.cancelled && program(t),
			card($t`Spelers (${t.players.length})`, t.players.length ? h('ul', { class: 'lines' }, t.players.map((p) => row(null, name(p.id), [p.reply === 'yes' ? $t('Zei: komt') : p.reply === 'no' ? $t`Zei: komt niet${p.reason ? `, ${p.reason}` : ''}` : null], can ? tick(t, p) : p.reply ? h('span', { class: 'tag' + (p.reply === 'yes' ? '' : ' off') }, p.reply === 'yes' ? $t('Komt') : $t('Komt niet')) : null))) : h('p', {}, group(t.group).free ? $t('Nog niemand ingeschreven.') : $t('Er zitten nog geen spelers in deze groep.')),
				can && left(t) > 0 && btn(left(t) === t.players.length ? $t('Iedereen aanwezig') : $t('De rest is aanwezig'), async () => put('presence', { training: t.id, status: Object.fromEntries(t.players.filter((p) => !p.status).map((p) => [p.id, 'present'])) }, $t('Bewaard.')), { class: 'wide' }),
				!can && !t.cancelled && t.players.length > 0 && h('p', { class: 'small' }, $t('Aanwezigheden vul je in vanaf de dag van de training.'))),
			t.trials.length > 0 && card($t('Komt proberen'), h('ul', { class: 'lines' }, t.trials.map((x) => row(null, x.name, x.came === 'yes' ? $t('Is gekomen') : x.came === 'no' ? $t('Is niet gekomen') : null, can && h('div', { class: 'pick' }, btn($t('Ja'), async () => put('trial', { training: t.id, id: x.id, came: x.came === 'yes' ? null : true }), { 'aria-pressed': String(x.came === 'yes'), 'aria-label': $t`${x.name} is gekomen` }), btn($t('Nee'), async () => put('trial', { training: t.id, id: x.id, came: x.came === 'no' ? null : false }), { 'aria-pressed': String(x.came === 'no'), 'aria-label': $t`${x.name} is niet gekomen` })))))),
			card($t('Wat gaan we doen?'), t.plan && h('p', { class: 'details' }, t.plan), btn(t.plan ? $t('Wijzigen') : $t('Invullen'), async () => text(t, 'plan', $t('Wat gaan we doen?'), $t('De spelers en de ouders lezen dit vooraf.')))),
			card($t('Hoe ging het?'), t.report && h('p', { class: 'details' }, t.report), btn(t.report ? $t('Wijzigen') : $t('Invullen'), async () => text(t, 'report', $t('Hoe ging het?'), $t('Alleen de trainers en het bestuur lezen dit.')))),
			!t.cancelled && t.day >= d.today && btn($t('Training aflassen'), async () => sheet($t('Training aflassen?'), h('p', {}, $t('De spelers en de ouders zien dat ze niet doorgaat. Wie meldingen heeft, krijgt een bericht.')), (close) => btn($t('Aflassen'), async () => { await put('training', { training: t.id, cancelled: true }, $t('De training is afgelast.')); close() }, { class: 'main wide' })), { class: 'wide' })]
	}
	const home = () => {
		const now = d.trainings.filter((t) => t.day === d.today), todo = d.trainings.filter((t) => t.day < d.today && !t.cancelled && t.players.length && left(t) === t.players.length).reverse(), next = d.trainings.filter((t) => t.day > d.today), done = d.trainings.filter((t) => t.day < d.today && !todo.includes(t)).reverse(), list = (x) => h('ul', { class: 'lines' }, x.map(line))
		const people = (g) => sheet(g.name, g.players.length ? h('ul', { class: 'lines plain' }, g.players.slice().sort((a, b) => name(a).localeCompare(name(b), 'nl')).map((p) => row(null, name(p), null, (d.phones[p] || []).map(([who, tel]) => h('a', { class: 'button', href: 'tel:' + tel.replace(/[^\d+]/g, ''), 'aria-label': $t`Bel ${who} van ${name(p)}` }, who === 'Eigen nummer' ? $t('Bellen') : who.split(' ')[0]))))) : h('p', {}, $t('Nog geen spelers.')))
		return [
			!d.groups.length && card(null, h('p', {}, $t('Het bestuur heeft je nog geen groep gegeven.'))),
			now.length > 0 && card($t('Vandaag'), list(now)), todo.length > 0 && card($t('Nog in te vullen'), list(todo)),
			d.groups.length > 0 && card($t('Volgende trainingen'), next.length ? list(next.slice(0, 8)) : h('p', {}, $t('Er zijn geen trainingen gepland.'))),
			d.groups.length > 0 && card($t('Jouw groepen'), h('ul', { class: 'lines' }, d.groups.map((g) => row(null, g.name, g.free ? $t('Vrij spelen') : g.players.length === 1 ? $t('1 speler') : $t`${g.players.length} spelers`, !g.free && btn($t('Bekijken'), async () => people(g), { 'aria-label': $t`Spelers van ${g.name}` }))))),
			done.length > 0 && card($t('Voorbij'), h('details', {}, h('summary', {}, $t`${done.length} ${done.length === 1 ? $t('training') : $t('trainingen')} van de laatste drie weken`), list(done))),
			...extra()]
	}
	return {
		load: async () => { d = await api('GET', 'trainer') },
		ready: () => !!d,
		name: () => d?.name.split(' ')[0] || '',
		back: () => { if (!open) return false; open = null; return true },
		under: () => !!open,
		title: () => { const t = open && d.trainings.find((x) => x.id === open); return t ? group(t.group).name : $t`Dag ${d.name.split(' ')[0]}` },
		sub: () => { const t = open && d.trainings.find((x) => x.id === open); return t ? `${big(day(t.day))}, ${hours(t)}` : big(day(d.today)) },
		body: () => { const t = open && d.trainings.find((x) => x.id === open); if (open && !t) open = null; return (t ? training(t) : home()).filter(Boolean) },
	}
}
