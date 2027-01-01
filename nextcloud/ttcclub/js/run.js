/* Giving a training: one part after the other with a clock that counts down. On the phone of the trainer and on the page of the board.
   The clock goes by the time of day and is kept on the device, so a locked screen or loading the page again changes nothing. */
window.ttcRun = (k) => {
	'use strict'
	const { h, drawing, rate } = k, film = window.ttcFilm
	const DAY = 86400000
	const read = (id) => { try { const s = JSON.parse(localStorage.getItem('ttc-run')); return s?.id === id && Date.now() - s.began < DAY / 2 ? s : null } catch { return null } }
	const write = (s) => { try { s ? localStorage.setItem('ttc-run', JSON.stringify(s)) : localStorage.removeItem('ttc-run') } catch { /* then only as long as this page is open */ } }
	const minutes = (b) => b.minutes || b.items.reduce((t, i) => t + (i.minutes || 0), 0)
	const mm = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
	const clock = (from, n) => { const [a, b] = from.split(':').map(Number), m = a * 60 + b + n; return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }

	/** What the server or the board knows of an exercise, as it is shown. */
	const shape = (i) => ({ title: i.title || $t`Oefening ${i.card}`, text: [i.variant && $t`Variatie: ${i.variant}`, i.text, i.info].filter(Boolean).join('\n'), repeat: i.repeat, note: i.note, ways: i.text, minutes: i.minutes, draw: i.draw })
	/** Item: { title, text, repeat, note, minutes, draw }, the same from the server and from the cards of the board. */
	const items = (b) => b.items.length > 0 && h('ul', { class: 'run-items' }, b.items.map(shape).map((i) => h('li', {}, i.draw && h('img', { src: drawing(i.draw), alt: $t`Tekening: ${i.title}`, loading: 'lazy' }), h('div', {}, h('strong', {}, i.title), i.minutes && h('span', { class: 'run-min' }, $t`${i.minutes} min`), film.can(i.ways, i.repeat) && h('button', { type: 'button', class: 'run-film', onclick: () => film.open(h, i.title, i.ways, i.repeat) }, $t('Filmpje bekijken')), i.text && h('p', {}, i.text), i.repeat && h('p', {}, $t`Herhalen vanaf ${i.repeat}`), i.note && h('p', { class: 'run-note' }, i.note)))))
	/** All parts under each other, to read beforehand. */
	const plan = (blocks, start) => { let at = 0; return h('ol', { class: 'run-plan' }, blocks.map((b) => { const m = minutes(b), when = clock(start, at); at += m; return h('li', {}, h('div', { class: 'run-head' }, h('h3', {}, b.name), h('span', {}, [when, m && $t`${m} min`].filter(Boolean).join(' · '))), b.info && h('p', { class: 'run-info' }, b.info), items(b)) })) }

	const open = (id, title, blocks, closed = () => {}) => {
		const length = blocks.map((b) => minutes(b) * 60000), last = blocks.length - 1
		let s = read(id), sound = null, lock = null, shown = -1, ended = null
		if (!s || s.i > last) s = { id, began: Date.now(), i: 0, used: 0, since: null, done: false }
		const spent = () => s.used + (s.since === null ? 0 : Date.now() - s.since)
		// A phone gives sound only after a tap, so it is made ready at "Start".
		const ready = () => { try { sound ??= new (window.AudioContext || window.webkitAudioContext)(); sound.resume() } catch { /* no sound here */ } }
		const signal = () => {
			try { for (const n of [0, .35, .7]) { const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime + n; o.frequency.value = 880; g.gain.value = .5; o.connect(g).connect(sound.destination); o.start(t); o.stop(t + .22) } } catch { /* no sound here */ }
			navigator.vibrate?.([300, 150, 300])
		}
		const awake = async (on) => { try { if (!on) { await lock?.release(); lock = null } else if (!lock || lock.released) lock = await navigator.wakeLock.request('screen') } catch { /* then the screen goes dark by itself */ } }
		const go = (i) => { ended = null; s = { ...s, i, used: 0, since: s.since === null ? null : Date.now(), done: false }; write(s); draw() }
		const press = () => {
			ready()
			s = s.done ? { ...s, i: 0, used: 0, since: Date.now(), done: false } : s.since === null ? { ...s, since: Date.now() } : { ...s, used: spent(), since: null }
			write(s); awake(s.since !== null); draw()
		}
		const face = h('div', { class: 'run-clock', role: 'timer' }), bar = h('div', { class: 'run-bar', 'aria-hidden': 'true' }, h('i')), of = h('p', { class: 'run-of' }), name = h('h2', { tabindex: -1 }), main = h('button', { type: 'button', class: 'run-main', onclick: press }), body = h('div', { class: 'run-body' }), next = h('p', { class: 'run-next', role: 'status' })
		const back = h('button', { type: 'button', onclick: () => go(s.i - 1) }, $t('Vorige')), on = h('button', { type: 'button', onclick: () => go(s.i + 1) }, $t('Volgende')), again = h('button', { type: 'button', class: 'run-again', onclick: () => go(s.i) }, $t('Dit deel opnieuw'))
		// How the part went: right after it, or any time while it is on.
		const judged = () => s.done ? null : ended !== null && rate.fits(blocks[ended]) ? ended : s.i
		const judge = rate?.may(id) && h('button', { type: 'button', class: 'run-judge', onclick: () => { const i = judged(); rate.open(id, i === null ? title : blocks[i].name, i).then(() => { ended = null; draw() }).catch((e) => rate.say(e.message, true)) } })
		const tick = () => {
			let rang = false
			while (s.since !== null && length[s.i] > 0 && spent() >= length[s.i]) { // also the parts that passed while the screen was off
				rang = true; ended = s.i
				s = s.i < last ? { ...s, i: s.i + 1, since: s.since + length[s.i] - s.used, used: 0 } : { ...s, used: length[s.i], since: null, done: true }
			}
			if (rang) { write(s); signal(); if (s.done) awake(false); return draw() }
			const total = length[s.i], left = total ? Math.max(0, Math.ceil((total - spent()) / 1000)) : Math.floor(spent() / 1000)
			face.textContent = s.done ? $t('Klaar!') : mm(left)
			face.classList.toggle('soon', !s.done && total > 0 && left <= 60 && s.since !== null)
			bar.firstChild.style.width = (s.done ? 100 : total ? Math.min(100, spent() / total * 100) : 0) + '%'
		}
		const draw = () => {
			const b = blocks[s.i]
			of.textContent = $t`Deel ${s.i + 1} van ${blocks.length}`
			name.textContent = b.name
			main.textContent = s.done ? $t('Opnieuw beginnen') : s.since !== null ? $t('Pauze') : spent() > 0 ? $t('Verder') : $t('Starten')
			back.disabled = s.i === 0; on.disabled = s.i === last
			next.textContent = s.i < last ? $t`Straks: ${blocks[s.i + 1].name}` : $t('Dit is het laatste deel.')
			if (shown !== s.i) { shown = s.i; body.replaceChildren(...[b.info && h('p', { class: 'run-info' }, b.info), items(b)].filter(Boolean)); d.scrollTop = 0 }
			if (judge) { const i = judged(); judge.hidden = i !== null && !rate.fits(blocks[i]); judge.textContent = i === null ? $t('Hoe ging de training?') : i === s.i ? $t('Dit deel beoordelen') : $t`Hoe ging ${blocks[i].name}?`; judge.classList.toggle('now', i !== s.i) }
			tick()
		}
		const seen = () => { if (document.visibilityState === 'visible') { tick(); if (s.since !== null) awake(true) } }
		const d = h('dialog', { class: 'run', 'aria-label': title }, h('div', { class: 'run-in' }, h('div', { class: 'run-top' }, h('span', {}, title), h('button', { type: 'button', onclick: () => d.close() }, $t('Sluiten'))), of, name, face, bar, h('div', { class: 'run-acts' }, back, main, on), judge, again, next, body, h('p', { class: 'run-hint' }, $t('Op het einde van elk deel hoor je een signaal en begint het volgende. Laat dit scherm open: is je gsm vergrendeld, dan loopt de tijd door, maar zonder geluid.'))))
		const beat = setInterval(tick, 250)
		document.addEventListener('visibilitychange', seen)
		d.addEventListener('close', () => { clearInterval(beat); document.removeEventListener('visibilitychange', seen); awake(false); sound?.close().catch(() => {}); d.remove(); closed() })
		document.body.append(d)
		d.showModal(); name.focus()
		if (s.since !== null) awake(true)
		draw()
	}
	return { open, plan, busy: (id) => { const s = read(id); return !!s && !s.done && (s.since !== null || s.used > 0) } }
}
