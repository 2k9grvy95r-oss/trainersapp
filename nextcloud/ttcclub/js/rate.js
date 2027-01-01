/* How a training went, what a player can work on, and a proposal for a training: on the phone and on the page of the board.
   See Rating.php and Advice.php; this only shows it and sends what was tapped. */
window.ttcRate = (k) => {
	'use strict'
	const { h, say, drawing } = k, film = window.ttcFilm
	const FOCUS = { serve: $t('Opslag'), return: $t('Terugslag van de opslag'), backhand: $t('Rughand'), forehand: $t('Voorhand'), topspin: $t('Topspin'), block: $t('Block'), push: $t('Snijden'), flip: $t('Flip'), counter: $t('Contra'), short_game: $t('Kort spel'), footwork: $t('Voetenwerk'), control: $t('Controle en regelmaat'), tactics: $t('Tactiek'), attack: $t('Aanvallen'), defense: $t('Verdedigen'), match_play: $t('Wedstrijd spelen') }
	const ASPECTS = [['technique', $t('Techniek')], ['physical', $t('Fysiek')], ['mental', $t('Mentaal')], ['behaviour', $t('Gedrag')]], aspect = (n) => ASPECTS.find((a) => a[0] === n)?.[1] || n
	/** The parts of a training as in the booklet with the cards; a proposal fills them, and a training of 60 minutes starts with them. */
	const SLOTS = [[$t('Algemene opwarming'), 6, 'warmup', $t('Rustig inlopen met wisselende tempo’s en loopvormen, gewrichten losmaken, dynamisch rekken. Bij jeugd: een tikspel.')], [$t('Inspelen aan tafel'), 6, 'control', $t('Eenvoudige controle-oefeningen op rustig tempo. Voorhand op voorhand, dan rughand op rughand.')], [$t('Controle-oefening'), 12, 'control', $t('Techniek aanleren of vastzetten met volle concentratie. Start elke reeks met een opslag.')], [$t('Voetenwerk'), 12, 'footwork', $t('Verplaatsen met de juiste slag. Na 3 tot 4 minuten wisselen A en B.')], [$t('Tactisch, opslag en return'), 10, 'tactical', $t('Opslag en derde bal, op wedstrijdtempo.')], [$t('Wedstrijdvorm'), 8, '', $t('Vrij spel of sets met een opdracht.')], [$t('Afsluiting'), 6, '', $t('Uitspelen op rustig tempo, uitlopen en kort nabespreken.')]]
	const slot = (n, minutes) => { const [name, m, type, info] = SLOTS[n]; return { name, minutes: minutes || m, ...(type ? { type } : {}), info, items: [] } }
	const named = (t, card) => t === card && /^\d/.test(card || '') ? $t`Oefening ${card}` : t
	const tap = (text, f, props = {}) => h('button', { type: 'button', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await f() } catch (x) { say(x.message, true) } finally { b.disabled = false } }, ...props }, text)
	const decimal = (n) => n.toLocaleString($loc, { maximumFractionDigits: 1 })

	const dialog = (title, closed = () => {}) => {
		const body = h('div', { class: 'rate-body' }), name = h('h2', { tabindex: -1 }, title)
		const d = h('dialog', { class: 'run rate', 'aria-label': title }, h('div', { class: 'run-in' }, h('div', { class: 'run-top' }, name, h('button', { type: 'button', onclick: () => d.close() }, $t('Sluiten'))), body))
		d.addEventListener('close', () => { d.remove(); closed() })
		document.body.append(d); d.showModal(); name.focus()
		return { d, body }
	}

	// --- giving scores ---------------------------------------------------------------------------
	const five = (label, now, f) => h('div', { class: 'rate-five', role: 'group', 'aria-label': label }, [1, 2, 3, 4, 5].map((n) => h('button', { type: 'button', 'aria-pressed': String(now === n), 'aria-label': $t`${n} op 5`, onclick: () => f(now === n ? null : n) }, String(n))))
	const HARD = [['easy', $t('Te makkelijk')], ['ok', $t('Goed')], ['hard', $t('Te moeilijk')]]
	/** Part: only the exercises of this part, straight after it; without it the whole training and the players. io = { get, set(values) } */
	const open = async (title, io, part = null, closed) => {
		let data = await io.get()
		const { d, body } = dialog(title, async () => { while (waiting.length) if (!await send()) break; closed?.() })
		const waiting = [] // what was tapped and not kept yet; a bad connection in the hall loses nothing while this is open
		const state = h('p', { class: 'run-hint', role: 'status' }), again = h('button', { type: 'button', hidden: true, onclick: () => send() }, $t('Opnieuw proberen'))
		let busy = null
		const send = () => busy ||= (async () => {
			let later = false
			try {
				while (waiting.length) { state.textContent = $t('Bewaren…'); later = !await io.set(waiting[0]); waiting.shift() }
				state.textContent = later ? $t('Bewaard op je gsm. Het wordt verstuurd zodra er weer internet is.') : $t('Bewaard.'); again.hidden = true
				return true
			} catch (e) { state.textContent = $t`Nog niet bewaard: ${e.message}`; again.hidden = false; return false } finally { busy = null }
		})()
		const keep = (values) => { waiting.push(values); send() }
		const items = data.items.filter((i) => part === null || i.part === part), list = items.length ? items : data.items
		const there = () => data.players.filter((p) => p.there)
		const item = (i) => {
			const s = data.scores[i.key] ||= { score: null, hard: null, note: null, own: {} }, box = h('section', { class: 'rate-item' })
			const remark = h('textarea', { rows: 2, maxlength: 500, value: s.note || '', onchange: () => { s.note = remark.value; keep({ item: i.key, note: remark.value }) } })
			const more = h('details', { open: !!s.note }, h('summary', {}, $t('Opmerking bij de oefening')), h('label', {}, $t('Alleen trainers lezen dit'), remark))
			const turn = (p) => { // as in the Tafeltennis App: better, struggled, and back to the group
				if (!s.score) return say($t('Geef eerst een cijfer aan de groep.'), true)
				const up = Math.min(5, s.score + 1), down = Math.max(1, s.score - 1), now = s.own[p.id]
				const next = now === undefined || now === null ? (up > s.score ? up : down) : now > s.score && down < s.score ? down : null
				if (next === null) delete s.own[p.id]; else s.own[p.id] = next
				keep({ item: i.key, own: { [p.id]: next } }); draw()
			}
			const draw = () => {
				const at = document.activeElement?.dataset?.p
				box.replaceChildren(h('h3', {}, i.key === 'all' ? $t('De hele training') : named(i.title, i.card)), h('p', { class: 'rate-label' }, $t('Hoe ging het met de groep?')), five($t('Cijfer voor de groep'), s.score, (n) => { s.score = n; keep({ item: i.key, score: n }); draw() }),
					h('div', { class: 'rate-hard', role: 'group', 'aria-label': $t('Moeilijkheid') }, HARD.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(s.hard === v), onclick: () => { s.hard = s.hard === v ? null : v; keep({ item: i.key, hard: s.hard }); draw() } }, t))),
					there().length ? h('div', { class: 'rate-people' }, there().map((p) => { const o = s.own[p.id], c = o === undefined || o === null || !s.score ? '' : o > s.score ? 'up' : o < s.score ? 'down' : ''; return h('button', { type: 'button', class: c, 'data-p': p.id, onclick: () => turn(p) }, p.name, c && h('small', {}, c === 'up' ? $t`beter (${o})` : $t`moeite (${o})`)) })) : h('p', { class: 'rate-label' }, $t('Er is niemand aanwezig.')), more)
				if (at) box.querySelector(`[data-p="${at}"]`)?.focus()
			}
			draw()
			return box
		}
		const person = (p) => {
			const v = data.views[p.id] ||= {}, box = h('details', { class: 'rate-person' }), head = h('summary', {})
			const text = (n, label, about) => { const f = h('textarea', { rows: 2, maxlength: 1000, value: v[n] || '', onchange: () => { v[n] = f.value; keep({ player: p.id, [n]: f.value }); tell() } }); return h('label', {}, label, h('small', {}, about), f) }
			const tell = () => { const got = ASPECTS.slice(1).filter(([n]) => v[n]).map(([n, t]) => `${t} ${v[n]}`); head.replaceChildren(p.name, h('small', {}, [...got, (v.note || v.internal) && $t('nota')].filter(Boolean).join(' · '))) }
			const rows = h('div'), draw = () => { rows.replaceChildren(...ASPECTS.slice(1).map(([n, t]) => h('div', { class: 'rate-row' }, h('span', {}, t), five($t`${t} van ${p.name}`, v[n], (x) => { v[n] = x; keep({ player: p.id, [n]: x }); draw(); tell() })))) }
			draw(); tell()
			box.append(head, rows, text('note', $t('Werkpunt of tip voor de speler'), $t('De speler en de ouders lezen dit.')), text('internal', $t('Voor de trainers'), $t('Alleen trainers lezen dit.')))
			return box
		}
		body.replaceChildren(h('p', { class: 'run-info' }, $t('Tik een cijfer voor de groep. Tik daarna wie opviel: één keer is beter, twee keer is moeite, drie keer is weer zoals de groep.')), ...list.map(item),
			...(part === null || !items.length ? [there().length > 0 && h('section', { class: 'rate-item' }, h('h3', {}, $t('Per speler')), h('p', { class: 'rate-label' }, $t('Fysiek, mentaal en gedrag van vandaag, en een nota. Alles mag leeg blijven.')), there().map(person))] : []).filter(Boolean),
			h('p', { class: 'run-hint' }, $t('De speler en de ouders zien in de app waar ze aan kunnen werken, zonder de cijfers.')), state, again, h('button', { type: 'button', class: 'run-main', onclick: () => d.close() }, $t('Klaar')))
	}

	// --- what someone can work on ----------------------------------------------------------------
	const why = ([from, what], self) => ({ training: () => $t`“${what}”`, internal: () => $t`“${what}”`, assessment: () => $t`Uit de beoordeling: “${what}”`, goal: () => $t`Doel: ${what}`, self: () => self ? $t`Je schreef zelf: “${what}”` : $t`Wil er zelf aan werken: “${what}”`, aspect: () => $t`${aspect(what)} scoort laag`, scores: () => what === null ? $t('Dit ging op training nog moeilijk') : $t`Gaat moeilijk op training, gemiddeld ${decimal(what)} op 5` })[from]?.()
	const cards = (list) => h('ul', { class: 'run-items' }, list.map((e) => { const name = named(e.title || e.id, e.id); return h('li', {}, e.draw && h('img', { src: drawing(e.draw), alt: $t`Tekening: ${name}`, loading: 'lazy' }), h('div', {}, h('strong', {}, name), e.for.length > 0 && h('span', { class: 'run-min' }, e.for.map((c) => FOCUS[c]).join(', ')), film.can(e.text, e.repeat) && h('button', { type: 'button', class: 'run-film', onclick: () => film.open(h, name, e.text, e.repeat) }, $t('Filmpje bekijken')), h('details', {}, h('summary', {}, $t('Uitleg')), h('p', {}, [e.variant && $t`Variatie: ${e.variant}`, e.text, e.repeat && $t`Herhalen vanaf ${e.repeat}`, e.info].filter(Boolean).join('\n'))))) }))
	const points = (a, self) => h('ul', { class: 'rate-points' }, a.focus.map((f) => h('li', {}, h('strong', {}, FOCUS[f.code]), f.why.map((w) => h('span', {}, why(w, self))))))
	const fine = (a) => a.good.length > 0 && [h('h3', {}, $t('Dit gaat goed')), h('p', { class: 'rate-tags' }, a.good.map((c) => h('span', {}, FOCUS[c])))]
	const nothing = (a) => !a.focus.length && !a.good.length && !a.aspects.length && !a.words.length && !a.hard.length && !a.strong.length
	/** For trainers: everything there is. */
	const view = (a) => h('div', { class: 'rate-view' }, nothing(a) ? h('p', {}, $t('Er is nog te weinig beoordeeld. Geef na een training cijfers, dan komt hier wat goed gaat, wat moeilijk is en welke oefeningen passen.')) : [
		h('p', { class: 'rate-label' }, $t('Uit de laatste drie maanden.')),
		a.aspects.length > 0 && h('dl', { class: 'rate-bars' }, a.aspects.slice().sort((x, y) => y.now - x.now).map((x) => h('div', {}, h('dt', {}, aspect(x.aspect)), h('dd', {}, h('i', { 'aria-hidden': 'true' }, h('b', { style: `width:${x.now * 20}%` })), h('span', {}, $t`${decimal(x.now)} op 5`), x.before !== null && Math.abs(x.now - x.before) > .2 && h('small', {}, x.now > x.before ? $t('beter dan voordien') : $t('minder dan voordien')))))),
		a.focus.length > 0 && [h('h3', {}, $t('Werkpunten')), points(a)], fine(a),
		[[$t('Moeilijke oefeningen'), a.hard], [$t('Sterke oefeningen'), a.strong]].map(([t, l]) => l.length > 0 && [h('h3', {}, t), h('p', { class: 'rate-tags' }, l.map((x) => h('span', {}, `${named(x.title, x.card)} (${decimal(x.mean)})`)))]),
		a.words.length > 0 && [h('h3', {}, $t('Nota’s van trainers')), h('ul', { class: 'rate-points' }, a.words.map((w) => h('li', {}, h('span', {}, w.text), h('small', {}, [new Intl.DateTimeFormat($loc, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(w.day + 'T00:00:00Z')), w.from === 'internal' && $t('alleen trainers')].filter(Boolean).join(', ')))))],
		a.exercises.length > 0 && [h('h3', {}, $t('Passende oefeningen')), cards(a.exercises)]])
	/** For the player and the parents. */
	const mine = (a) => nothing(a) && !a.exercises.length ? null : h('div', { class: 'rate-view' }, a.focus.length > 0 && points(a, true), fine(a), a.exercises.length > 0 && [h('h3', {}, $t('Oefen dit eens')), cards(a.exercises)])
	const person = async (name, get) => { const a = await get(); dialog(name).body.replaceChildren(view(a)) }

	// --- a proposal for a training -----------------------------------------------------------------
	/** io = { get(seed), use(blocks, rev), plan(blocks): how it is shown, full: there is a preparation already } */
	const propose = async (title, io) => {
		let seed = Date.now() % 100000, got = await io.get(seed)
		const { d, body } = dialog(title)
		const blocks = () => got.parts.map((p) => ({ ...slot(p.slot, p.minutes), items: p.items.map((i) => ({ card: i.card, minutes: i.minutes, ...(i.for.length ? { note: $t`Werkpunt: ${i.for.map((c) => FOCUS[c]).join(', ')}` } : {}) })) }))
		const shown = () => blocks().map((b, n) => ({ ...b, items: b.items.map((i, m) => ({ ...got.parts[n].items[m].told, minutes: i.minutes, note: i.note })) }))
		const draw = () => body.replaceChildren(...[
			h('p', { class: 'run-info' }, got.known ? $t`${got.minutes} minuten voor ${got.players} spelers. Van ${got.known} van hen weten we al wat goed en moeilijk gaat.` : $t`${got.minutes} minuten voor ${got.players} spelers. Er is van deze spelers nog niets beoordeeld, dus dit is een gewone, afwisselende training. Hoe meer je beoordeelt, hoe beter het voorstel past.`),
			got.focus.length > 0 && h('section', { class: 'rate-item' }, h('h3', {}, $t('Hier hebben ze het moeilijk mee')), h('ul', { class: 'rate-points' }, got.focus.map((f) => h('li', {}, h('strong', {}, FOCUS[f.code]), h('span', {}, f.who.length ? f.who.join(', ') : f.n === 1 ? $t('1 speler') : $t`${f.n} spelers`))))),
			h('div', { class: 'rate-acts' }, tap($t('Dit voorstel gebruiken'), async () => { await io.use(blocks(), got.rev); d.close(); say($t('Het voorstel staat in de voorbereiding.')) }, { class: 'run-main' }), tap($t('Ander voorstel'), async () => { got = await io.get(++seed); draw(); d.scrollTop = 0 })),
			io.full && h('p', { class: 'run-hint' }, $t('Wat er nu in de voorbereiding staat, wordt vervangen.')), io.plan(shown())].filter(Boolean))
		draw()
	}
	return { open, person, view, mine, propose, start: () => SLOTS.map((_, n) => slot(n)), ratable: (b) => b.type !== 'warmup' && (b.items.length > 0 || ['control', 'footwork', 'tactical'].includes(b.type)) }
}
