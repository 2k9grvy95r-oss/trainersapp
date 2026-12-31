/* The trainer in the app of the members: the own groups, and who is there. See Coach.php: more than this the server does not give. */
window.ttcMineTrainer = (k) => {
	'use strict'
	const { h, api, btn, say, sheet, card, row, date, day, big, full, draw, extra } = k
	let d = null, open = null // the training that is shown
	const STATUS = { present: ['Aanwezig', ''], late: ['Te laat', 'wait2'], excused: ['Verwittigd', 'wait2'], absent: ['Afwezig', 'off'] }
	const put = async (path, body, text) => { d = await api('POST', 'trainer/' + path, body); draw(); if (text) say(text) }
	const group = (id) => d.groups.find((g) => g.id === id)
	const name = (id) => d.names[id] || 'Speler'
	const hours = (t) => [t.end ? `${t.start} tot ${t.end}` : t.start, t.location].filter(Boolean).join(', ')
	const past = (t) => t.day <= d.today
	const left = (t) => t.players.filter((p) => !p.status).length
	const line = (t) => {
		const yes = t.players.filter((p) => p.reply === 'yes').length, no = t.players.filter((p) => p.reply === 'no').length
		return row(date(t.day), group(t.group).name, [hours(t), t.cancelled ? null : t.players.some((p) => p.status) ? `${t.players.filter((p) => ['present', 'late'].includes(p.status)).length} van ${t.players.length} aanwezig` : [yes && `${yes} komt`.replace(/^([^1]|1\d.*) komt/, '$1 komen'), no && `${no} afgemeld`].filter(Boolean).join(', ')],
			t.cancelled ? h('span', { class: 'tag off' }, 'Gaat niet door') : t.day <= d.today && t.players.length > 0 && left(t) === t.players.length ? h('span', { class: 'tag wait2' }, 'Invullen') : null, () => { open = t.id; history.pushState({ under: true }, ''); draw(); scrollTo(0, 0) })
	}
	const tick = (t, p) => {
		const save = (s) => put('presence', { training: t.id, status: { [p.id]: s } })
		const other = () => sheet(name(p.id), null, (close) => h('div', { class: 'say-list' }, Object.entries(STATUS).map(([v, [text]]) => btn(text, async () => { await save(v); close() }, { class: 'wide', 'aria-pressed': String(p.status === v) })), p.status && btn('Leegmaken', async () => { await save(null); close() }, { class: 'wide' })))
		if (p.status) return h('button', { type: 'button', class: `tag given ${STATUS[p.status][1]}`, 'aria-label': `${name(p.id)}: ${STATUS[p.status][0]}, wijzigen`, onclick: other }, STATUS[p.status][0])
		return h('div', { class: 'quick' }, btn('✓', async () => save('present'), { class: 'yes', 'aria-label': `${name(p.id)}: aanwezig` }), h('button', { type: 'button', class: 'no', 'aria-label': `${name(p.id)}: niet aanwezig of te laat`, onclick: other }, '✕'))
	}
	const text = (t, key, title, about) => { const f = h('textarea', { rows: 7, maxlength: 4000, value: t[key] || '' }); sheet(title, [h('p', { class: 'small' }, about), h('label', {}, 'Tekst', f)], (close) => btn('Bewaren', async () => { await put('training', { training: t.id, [key]: f.value }, 'Bewaard.'); close() }, { class: 'main wide' })) }
	const training = (t) => {
		const can = past(t) && !t.cancelled
		return [
			t.cancelled && card(null, h('p', {}, h('strong', {}, 'Deze training gaat niet door.')), t.day >= d.today && btn('Toch laten doorgaan', async () => put('training', { training: t.id, cancelled: false }, 'De training gaat door.'))),
			card(`Spelers (${t.players.length})`, t.players.length ? h('ul', { class: 'lines' }, t.players.map((p) => row(null, name(p.id), [p.reply === 'yes' ? 'Zei: komt' : p.reply === 'no' ? `Zei: komt niet${p.reason ? `, ${p.reason}` : ''}` : null], can ? tick(t, p) : p.reply ? h('span', { class: 'tag' + (p.reply === 'yes' ? '' : ' off') }, p.reply === 'yes' ? 'Komt' : 'Komt niet') : null))) : h('p', {}, group(t.group).free ? 'Nog niemand ingeschreven.' : 'Er zitten nog geen spelers in deze groep.'),
				can && left(t) > 0 && btn(left(t) === t.players.length ? 'Iedereen aanwezig' : 'De rest is aanwezig', async () => put('presence', { training: t.id, status: Object.fromEntries(t.players.filter((p) => !p.status).map((p) => [p.id, 'present'])) }, 'Bewaard.'), { class: 'wide' }),
				!can && !t.cancelled && t.players.length > 0 && h('p', { class: 'small' }, 'Aanwezigheden vul je in vanaf de dag van de training.')),
			t.trials.length > 0 && card('Komt proberen', h('ul', { class: 'lines' }, t.trials.map((x) => row(null, x.name, x.came === 'yes' ? 'Is gekomen' : x.came === 'no' ? 'Is niet gekomen' : null, can && h('div', { class: 'pick' }, btn('Ja', async () => put('trial', { training: t.id, id: x.id, came: x.came === 'yes' ? null : true }), { 'aria-pressed': String(x.came === 'yes'), 'aria-label': `${x.name} is gekomen` }), btn('Nee', async () => put('trial', { training: t.id, id: x.id, came: x.came === 'no' ? null : false }), { 'aria-pressed': String(x.came === 'no'), 'aria-label': `${x.name} is niet gekomen` })))))),
			card('Wat gaan we doen?', t.plan && h('p', { class: 'details' }, t.plan), btn(t.plan ? 'Wijzigen' : 'Invullen', async () => text(t, 'plan', 'Wat gaan we doen?', 'De spelers en de ouders lezen dit vooraf.'))),
			card('Hoe ging het?', t.report && h('p', { class: 'details' }, t.report), btn(t.report ? 'Wijzigen' : 'Invullen', async () => text(t, 'report', 'Hoe ging het?', 'Alleen de trainers en het bestuur lezen dit.'))),
			!t.cancelled && t.day >= d.today && btn('Training aflassen', async () => sheet('Training aflassen?', h('p', {}, 'De spelers en de ouders zien dat ze niet doorgaat. Wie meldingen heeft, krijgt een bericht.'), (close) => btn('Aflassen', async () => { await put('training', { training: t.id, cancelled: true }, 'De training is afgelast.'); close() }, { class: 'main wide' })), { class: 'wide' })]
	}
	const home = () => {
		const now = d.trainings.filter((t) => t.day === d.today), todo = d.trainings.filter((t) => t.day < d.today && !t.cancelled && t.players.length && left(t) === t.players.length).reverse(), next = d.trainings.filter((t) => t.day > d.today), done = d.trainings.filter((t) => t.day < d.today && !todo.includes(t)).reverse(), list = (x) => h('ul', { class: 'lines' }, x.map(line))
		const people = (g) => sheet(g.name, g.players.length ? h('ul', { class: 'lines plain' }, g.players.slice().sort((a, b) => name(a).localeCompare(name(b), 'nl')).map((p) => row(null, name(p), null, (d.phones[p] || []).map(([who, tel]) => h('a', { class: 'button', href: 'tel:' + tel.replace(/[^\d+]/g, ''), 'aria-label': `Bel ${who} van ${name(p)}` }, who === 'Eigen nummer' ? 'Bellen' : who.split(' ')[0]))))) : h('p', {}, 'Nog geen spelers.'))
		return [
			!d.groups.length && card(null, h('p', {}, 'Het bestuur heeft je nog geen groep gegeven.')),
			now.length > 0 && card('Vandaag', list(now)), todo.length > 0 && card('Nog in te vullen', list(todo)),
			d.groups.length > 0 && card('Volgende trainingen', next.length ? list(next.slice(0, 8)) : h('p', {}, 'Er zijn geen trainingen gepland.')),
			d.groups.length > 0 && card('Jouw groepen', h('ul', { class: 'lines' }, d.groups.map((g) => row(null, g.name, g.free ? 'Vrij spelen' : g.players.length === 1 ? '1 speler' : `${g.players.length} spelers`, !g.free && btn('Bekijken', async () => people(g), { 'aria-label': `Spelers van ${g.name}` }))))),
			done.length > 0 && card('Voorbij', h('details', {}, h('summary', {}, `${done.length} ${done.length === 1 ? 'training' : 'trainingen'} van de laatste drie weken`), list(done))),
			...extra()]
	}
	return {
		load: async () => { d = await api('GET', 'trainer') },
		ready: () => !!d,
		name: () => d?.name.split(' ')[0] || '',
		back: () => { if (!open) return false; open = null; return true },
		under: () => !!open,
		title: () => { const t = open && d.trainings.find((x) => x.id === open); return t ? group(t.group).name : `Dag ${d.name.split(' ')[0]}` },
		sub: () => { const t = open && d.trainings.find((x) => x.id === open); return t ? `${big(day(t.day))}, ${hours(t)}` : big(day(d.today)) },
		body: () => { const t = open && d.trainings.find((x) => x.id === open); if (open && !t) open = null; return (t ? training(t) : home()).filter(Boolean) },
	}
}
