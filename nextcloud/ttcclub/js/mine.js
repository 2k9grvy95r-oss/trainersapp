/* The club for members and parents: plain JavaScript, no build step. Text always goes in as text, never as HTML. */
(() => {
	'use strict'
	const set = document.body.dataset
	const box = document.getElementById('app')
	let me = null
	let who = null // the member that "Gegevens" shows
	let page = 'start'
	let room = null // the chat that is open
	let team = null // the team that "Competitie" shows
	let role = 'me' // one app for everyone: what someone is here, me (member or parent) or trainer; the board goes to Club itself

	const h = (tag, props = {}, ...kids) => {
		const el = document.createElement(tag)
		for (const [k, v] of Object.entries(props)) {
			if (v === null || v === undefined || v === false) continue
			if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
			else if (k === 'class') el.className = v
			else if (k === 'value') el.value = v
			else el.setAttribute(k, v === true ? '' : v)
		}
		el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false))
		return el
	}
	const api = async (method, path, body, quiet) => {
		let res
		try {
			res = await fetch(set.base + '/api/' + path, { method, headers: { 'X-Mijn': '1', 'Content-Type': 'application/json', Accept: 'application/json' }, credentials: 'same-origin', body: body && JSON.stringify(body) })
		} catch { throw new Error('Geen verbinding. Probeer opnieuw.') }
		const json = await res.json().catch(() => null)
		if (res.status === 401 && path.startsWith('trainer')) { set.trainer = ''; role = 'me'; me ? draw() : door(); throw Object.assign(new Error('Meld je opnieuw aan als trainer.'), { out: true }) }
		if (res.status === 401 && quiet) throw Object.assign(new Error(), { out: true })
		if (res.status === 401) { me = null; door(); throw Object.assign(new Error('Meld je opnieuw aan.'), { out: true }) }
		if (res.status === 429) throw new Error('Dat waren veel pogingen. Wacht enkele minuten en probeer opnieuw.')
		if (!res.ok || !json) throw Object.assign(new Error(json?.error || 'Dat lukte niet. Probeer opnieuw.'), { status: res.status })
		return json
	}
	const euro = (c) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(c / 100)
	const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat('nl-BE', { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
	const full = (d) => day(d, { day: 'numeric', month: 'long', year: 'numeric' })
	const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' }).format(new Date())
	const big = (t) => t.charAt(0).toUpperCase() + t.slice(1)
	const ICONS = { shop: 'M5 8h14l1 12H4zM8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5', ladders: 'M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8', tours: 'M4 5h6v5H4M4 14h6v5H4M10 7.5h4v9h-4M14 12h6', camps: 'M12 4L3 20h18zM12 12l-4 8M12 12l4 8', surveys: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3', fee: 'M3 6h18v12H3zM3 10h18M6.5 14.5h3', claims: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', follow: 'M4 18l5-6 4 3 7-9M15 6h5v5', device: 'M6 10a6 6 0 0 1 12 0v4l2 3H4l2-3zM10 20h4', club: 'M5 8h14l1 12H4zM8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5', start: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', agenda: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', sport: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1.2 4.5 3.4 4.8M17 6h3c0 3-1.2 4.5-3.4 4.8M12 14v3.5M8.5 20h7', chat: 'M4 5h16v11H10l-5 4v-4H4z', more: 'M5 6h14M5 12h14M5 18h14', card: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.5-6 8-6s8 2 8 6' }
	const icon = (n) => {
		const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
		s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[n]); s.append(p)
		return s
	}
	const say = (text, bad = false) => {
		document.querySelector('.say')?.remove()
		const el = h('div', { class: 'say' + (bad ? ' bad' : ''), role: bad ? 'alert' : 'status', popover: 'manual' }, text)
		document.body.append(el)
		el.showPopover?.()
		setTimeout(() => el.remove(), bad ? 7000 : 3500)
	}
	const btn = (text, f, props = {}) => {
		const b = h('button', { type: 'button', ...props }, text)
		b.addEventListener('click', async () => {
			b.disabled = true
			try { await f() } catch (e) { say(e.message, true) }
			b.disabled = false
		})
		return b
	}
	// A window from below; act returns what is under it.
	const sheet = (title, body, act) => {
		const close = () => d.close()
		const d = h('dialog', { 'aria-label': title }, h('div', {}, h('h2', {}, title), body, act?.(close), h('button', { type: 'button', class: 'wide', onclick: close }, 'Sluiten')))
		d.addEventListener('close', () => d.remove())
		d.addEventListener('click', (e) => { if (e.target === d) close() })
		document.body.append(d)
		d.showModal()
		return close
	}
	const copy = (text) => btn('Kopiëren', async () => {
		try { await navigator.clipboard.writeText(text) } catch { throw new Error('Kopiëren lukt niet op dit toestel. Hou je vinger op de tekst.') }
		say('Gekopieerd.')
	}, { 'aria-label': 'Kopieer ' + text })
	const update = (next, text) => { me = next; draw(); if (text) say(text) }

	// --- signing in ---
	/** A code of a member or of a trainer; the club knows which. Someone can be both on one phone. */
	const enter = async (code) => {
		const got = await api('POST', 'enter', { code })
		history.replaceState(null, '', location.pathname); scrollTo(0, 0)
		if (!got.trainer) { role = 'me'; page = 'start'; return load() }
		set.trainer = '1'
		role = 'trainer'
		await coach.load()
		draw()
	}
	/** With the account of Nextcloud, when the club linked it. Who signs out here, stays out until they ask for it. */
	const stay = (v) => { try { if (v === undefined) return localStorage.getItem('ttc-out') === '1'; v ? localStorage.setItem('ttc-out', '1') : localStorage.removeItem('ttc-out') } catch { return false } }
	const enterAs = async () => { const got = await api('POST', 'account', {}); stay(false); if (got.trainer) set.trainer = '1'; if (got.me) me = await api('GET', 'me') }
	const another = () => { const input = h('input', { class: 'code', maxlength: 12, autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX' }); sheet('Nog een code ingeven', [h('p', {}, 'Ben je lid of ouder en ook trainer? Geef hier de andere code in. Je wisselt dan bovenaan.'), h('label', {}, 'Je code', input)], (close) => btn('Aanmelden', async () => { await enter(input.value); close() }, { class: 'main wide' })) }
	/** Who is more than one thing here changes at the top. The board works in Club itself, with the account of Nextcloud. */
	const wasStaff = () => { try { return localStorage.getItem('ttc-staff') === '1' } catch { return false } }
	const roles = () => {
		const all = [me && ['me', 'Mijn club'], set.trainer && ['trainer', 'Trainer'], (set.staff || wasStaff()) && ['staff', 'Beheer']].filter(Boolean)
		try { localStorage.setItem('ttc-app', JSON.stringify(all.map((x) => x[0]))) } catch { /* only this visit */ }
		return all.length < 2 ? null : h('div', { class: 'roles', role: 'group', 'aria-label': 'Wat wil je zien?' }, all.map(([k, text]) => k === 'staff' ? h('a', { href: set.board }, text)
			: h('button', { type: 'button', 'aria-pressed': String(role === k), onclick: async () => { try { if (k === 'trainer' && !coach.ready()) await coach.load(); role = k; page = 'start'; room = null; draw(); scrollTo(0, 0) } catch (e) { say(e.message, true) } } }, text)))
	}
	const door = (step = set.mails ? 'mail' : 'code', mail = '') => {
		const given = new URLSearchParams(location.hash.slice(1)).get('code') || ''
		if (given) step = 'code'
		const error = h('p', { class: 'error', role: 'alert' })
		const send = (text, f) => {
			const b = h('button', { class: 'main wide' }, text)
			return [error, b, async (e) => {
				e.preventDefault()
				error.textContent = ''
				b.disabled = true
				try { await f() } catch (x) { error.textContent = x.message }
				b.disabled = false
			}]
		}
		let form
		if (!set.open && !set.coaches) form = h('p', {}, 'De toegang voor leden staat nog niet open. Vraag het aan het bestuur.')
		else if (step === 'mail' && set.open) {
			const input = h('input', { type: 'email', required: true, autocomplete: 'email', value: mail })
			const [err, b, go] = send('Stuur mij een code', async () => { await api('POST', 'code', { email: input.value }); door('sent', input.value) })
			form = h('form', { onsubmit: go }, h('label', {}, 'Je e-mailadres bij de club', input), err, b, h('button', { type: 'button', class: 'link', onclick: () => door('code') }, 'Ik heb al een code'))
		} else {
			const input = h('input', { class: 'code', required: true, maxlength: 12, autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX', value: given })
			const [err, b, go] = send('Aanmelden', async () => {
				await enter(input.value)
			})
			form = h('form', { onsubmit: go }, step === 'sent' && h('p', {}, `Hoort ${mail} bij een lid of ouder, dan krijg je zo een e-mail met je code. Kijk ook bij de ongewenste e-mails.`),
				h('label', {}, step === 'sent' ? 'De code uit je mailbox' : 'Je code', input), err, b,
				set.mails && set.open ? h('button', { type: 'button', class: 'link', onclick: () => { history.replaceState(null, '', location.pathname); door('mail', mail) } }, 'Stuur mij een code') : h('p', { class: 'small' }, 'Nog geen code? Vraag ze aan het bestuur.'))
		}
		box.replaceChildren(h('div', { class: 'door' }, h('img', { src: set.logo, alt: set.club }), h('h1', {}, 'Welkom bij je club'), h('section', { class: 'card' }, h('h2', {}, set.coaches ? 'Lid, ouder of trainer' : 'Lid of ouder'), form),
			set.account && btn('Openen met mijn Nextcloud-account', async () => { await enterAs(); role = me ? 'me' : 'trainer'; page = 'start'; if (!me) await coach.load(); draw() }, { class: 'main wide' }),
			h('a', { class: 'button wide staff', href: set.board }, set.staff ? 'Naar het beheer van de club' : 'Bestuurslid? Via Nextcloud'),
			me || role === 'trainer' ? btn('Terug', async () => draw(), { class: 'wide' }) : null))
	}

	// --- pieces ---
	const card = (title, ...kids) => h('section', { class: 'card' }, title && h('h2', {}, title), kids)
	/** open: what happens when the text is touched. */
	const row = (left, title, under, right, open) => { const text = [h('strong', {}, title), [under].flat().filter(Boolean).map((t) => h('span', {}, t))]; return h('li', { class: 'row' }, left, open ? h('button', { type: 'button', class: 'text open', onclick: open }, text) : h('div', { class: 'text' }, text), right) }
	const date = (d) => h('span', { class: 'date', 'aria-hidden': 'true' }, h('b', {}, day(d, { day: 'numeric' })), day(d, { month: 'short' }).replace('.', ''))
	const hours = (a, b) => a ? (b ? `${a} tot ${b}` : a) : null
	const whenOf = (a) => [big(day(a.day)), a.until && a.until !== a.day && `tot ${day(a.until, { day: 'numeric', month: 'long' })}`, hours(a.start, a.end)].filter(Boolean).join(', ')
	const several = () => me.people.length > 1

	const pay = (p, f) => {
		const line = (label, text) => h('div', { class: 'row' }, h('div', { class: 'text' }, h('span', {}, label), h('strong', {}, text)), copy(text))
		sheet(`${f.name} ${f.season}${several() ? ` van ${p.first}` : ''}`, [h('p', {}, me.pay ? 'Schrijf het bedrag over met deze gegevens. Neem de mededeling precies over, dan herkent de club je betaling.' : 'Vraag het rekeningnummer aan het bestuur. Zet deze mededeling bij je betaling.'),
			line('Bedrag', euro(f.left)), me.pay && line('Rekeningnummer', me.pay.iban), f.reference && line('Mededeling', f.reference),
			h('p', { class: 'small' }, 'Heb je al betaald? Dan verdwijnt dit zodra de club haar rekening bijwerkt.')])
	}
	const signUp = (a, s) => {
		const mine = s.mine.find((x) => x.player === (s.for || s.mine[0].player))
		const count = h('select', {}, Array.from({ length: s.most }, (_, n) => h('option', { value: n + 1 }, String(n + 1))))
		count.value = String(mine.people || 1)
		const answer = h('input', { type: 'text', maxlength: 300, value: mine.answer || '' })
		const put = async (people, text) => update(await api('POST', 'activity', { activity: a.id, player: mine.player, people, answer: answer.value }), text)
		if (s.most === 1 && !s.question && !mine.people) return put(1, `${mine.first} is ingeschreven.`)
		sheet(`${a.title}: ${mine.first}`, [s.most > 1 && h('label', {}, 'Met hoeveel personen?', count), s.question && h('label', {}, s.question, answer)], (close) => [
			btn(mine.people ? 'Bewaren' : 'Inschrijven', async () => { await put(Number(count.value), mine.people ? 'Bewaard.' : `${mine.first} is ingeschreven.`); close() }, { class: 'main wide' }),
			mine.people > 0 && btn('Toch niet komen', async () => { await put(0, `${mine.first} is uitgeschreven.`); close() }, { class: 'wide' })])
	}
	const places = (s) => [s.left !== null && s.open && (s.left === 0 ? 'Volzet' : s.left === 1 ? 'Nog 1 plaats' : `Nog ${s.left} plaatsen`), s.until && s.open && `Inschrijven tot en met ${day(s.until, { day: 'numeric', month: 'long' })}`, !s.open && 'Inschrijven is afgesloten'].filter(Boolean).join('. ')
	const signButtons = (a) => a.signup && h('div', { class: 'row' }, a.signup.mine.map((x) => {
		const text = several() ? `${x.first}: ` : ''
		const now = x.people > 0 ? (x.people > 1 ? `komt met ${x.people}` : 'komt') : null
		if (!a.signup.open || (!x.people && a.signup.left === 0)) return x.people > 0 && h('span', { class: 'tag' }, big(text + now))
		return btn(x.people ? big(text + now) + ', wijzigen' : text + (several() ? 'inschrijven' : 'Inschrijven'), async () => signUp(a, { ...a.signup, for: x.player }), x.people ? {} : { class: 'main' })
	}))
	const helpers = (e) => {
		const list = h('ul', { style: 'list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:14px' })
		const fill = () => {
			const now = me.help.find((x) => x.id === e.id)
			if (!now) return
			list.replaceChildren(...now.rows.map((r) => row(null, r.task, [`${big(day(r.day, { weekday: 'short', day: 'numeric', month: 'short' }))}, ${hours(r.start, r.end)}`, r.left ? (r.left === 1 ? 'Nog 1 helper nodig' : `Nog ${r.left} helpers nodig`) : 'Genoeg helpers'],
				me.canHelp && h('div', { class: 'pick' }, me.people.map((p) => {
					const on = r.mine.includes(p.id)
					if (!on && !r.open) return null
					return btn((several() ? p.first : 'Ik help') + (on ? ' ✓' : ''), async () => { update(await api('POST', 'help', { need: r.id, player: p.id, on: !on }), on ? 'Uitgeschreven als helper.' : 'Bedankt om te helpen!'); fill() }, { 'aria-pressed': String(on) })
				})))))
		}
		fill()
		sheet(e.title, [h('p', {}, big(day(e.day))), e.details && h('p', { class: 'details' }, e.details), more.call(e), e.rows.length ? list : h('p', {}, 'De taken staan er nog niet op.'), !me.canHelp && h('p', { class: 'small' }, me.calls[e.id] ? 'Het bestuur kiest met jou een taak.' : 'Inschrijven als helper doe je nu nog in de Tafeltennis App.')])
	}

	const more = window.ttcMineMore({ h, api, set, say, btn, sheet, copy, card, row, date, day, full, big, today, euro, update, several, me: () => me })

	const coach = window.ttcMineTrainer({ h, api, btn, say, sheet, card, row, date, day, big, full, draw: () => draw(), extra: () => [install(), card('Dit toestel', h('p', {}, 'Je bent hier aangemeld als trainer. Vergrendel je gsm, want je ziet namen van spelers.'), h('div', { class: 'row' }, !me && btn('Ook lid of ouder?', async () => another()),
		btn('Afmelden als trainer', async () => { await api('POST', 'trainer/out'); stay(true); set.trainer = ''; role = 'me'; me ? draw() : door() })))] })

	const club = window.ttcMineClub({ h, api, set, say, btn, sheet, copy, card, row, date, day, full, big, euro, update, several, me: () => me, open: (f) => { f(); under('club') } })

	// --- trainings and matches ---
	/**
	 * An answer on one line: two small signs as long as it is open, after that one tag that says what was answered.
	 * a: who, title, under, now, words {yes, maybe, no}, away, tag, note (null: no message is asked), ask, put(value, note)
	 */
	const SIGN = { yes: ['', '✓'], maybe: ['wait2', '?'], no: ['off', '✕'] }
	const answer = (a) => {
		const open = () => {
			const note = a.ask && h('input', { type: 'text', maxlength: 200, value: a.note || '' })
			sheet(a.title, [h('p', {}, a.under), a.away && h('p', { class: 'small' }, 'Je gaf door dat je die dag afwezig bent. Een antwoord hier gaat voor.'), note && h('label', {}, a.ask, note)], (close) =>
				h('div', { class: 'say-list' }, Object.entries(a.words).map(([v, t]) => btn([h('i', { class: v }, SIGN[v][1]), t], async () => { await a.put(v, v === 'yes' ? '' : note?.value.trim() || ''); close() }, { class: 'wide', 'aria-pressed': String(a.now === v), 'aria-label': `${a.who}: ${t}` }))))
		}
		if (a.now) return h('button', { type: 'button', class: `tag given ${SIGN[a.now][0]}`, 'aria-label': `${a.who}: ${a.away ? 'Afwezig' : a.words[a.now]}, wijzigen`, onclick: open }, a.away ? 'Afwezig' : `${SIGN[a.now][1]} ${a.tag?.[a.now] || a.words[a.now]}`)
		return h('div', { class: 'quick' }, btn('✓', async () => a.put('yes', ''), { class: 'yes', 'aria-label': `${a.who}: ${a.words.yes}` }), h('button', { type: 'button', class: 'no', 'aria-label': `${a.who}: ${a.words.no}${a.words.maybe ? ' of misschien' : ''}`, onclick: open }, '✕'))
	}
	/** One answer stands at the end of the line; those of several children stand under it, each with the name. */
	const answers = (r, list) => {
		if (list.length === 1) {
			const a = list[0]
			if (several()) r.querySelector('.text').append(h('span', { class: 'who' }, [a.who, a.hint].filter(Boolean).join(': ')))
			r.append(answer(a))
		}
		else if (list.length) r.append(h('div', { class: 'answers' }, list.map((a) => h('div', {}, h('span', {}, a.who, a.hint && h('small', {}, ` ${a.hint}`)), answer(a)))))
		return r
	}
	const trainingRow = (t) => {
		const title = t.free ? t.group : `Training ${t.group}`, under = [hours(t.start, t.end), t.location].filter(Boolean).join(', '), info = [t.trainer && `Trainer: ${t.trainer}`, t.note, t.plan].filter(Boolean)
		const r = row(date(t.day), title, [under], null, info.length > 0 && (() => sheet(title, [h('p', {}, `${big(day(t.day))}, ${under}`), ...info.map((x) => h('p', { class: 'details' }, x))])))
		if (t.cancelled) { r.append(h('span', { class: 'tag off' }, 'Gaat niet door')); return r }
		if (t.free) { // whoever wants to play takes a place
			const left = t.places === null ? null : Math.max(0, t.places - t.coming)
			r.querySelector('.text').append(h('span', {}, [t.coming === 1 ? '1 speler komt' : `${t.coming} spelers komen`, left !== null && (left ? `nog ${left} ${left === 1 ? 'plaats' : 'plaatsen'}` : 'volzet')].filter(Boolean).join(', ')))
			const put = (x, coming) => async () => update(await api('POST', 'training', { training: t.id, player: x.player, coming, reason: '' }), coming ? 'Ingeschreven.' : 'Uitgeschreven.')
			const list = t.mine.map((x) => x.reply === 'yes' ? btn(`${several() ? `${x.first} ` : ''}✓`, put(x, false), { class: 'given-in', 'aria-label': `${x.first} is ingeschreven, uitschrijven` }) : left !== 0 && btn(several() ? x.first : 'Inschrijven', put(x, true), { 'aria-label': `${x.first} inschrijven` })).filter(Boolean)
			list.length && r.append(h('div', { class: 'row' + (several() ? ' under' : '') }, list))
			return r
		}
		return answers(r, t.mine.map((x) => ({ who: x.first, title, under: `${big(day(t.day))}, ${under}`, now: x.reply, away: x.away, note: x.reason, ask: 'Bericht voor de trainer (mag leeg blijven)', words: several() ? { yes: 'Komt', no: 'Komt niet' } : { yes: 'Ik kom', no: 'Ik kom niet' },
			put: async (v, reason) => update(await api('POST', 'training', { training: t.id, player: x.player, coming: v === 'yes', reason }), 'Doorgegeven.') })))
	}
	const first = (id) => me.people.find((p) => p.id === id)?.first || ''
	/** Whether someone can play; and once the line-up is known, whether that is right. */
	const matchAnswers = (m) => m.day < today() || m.score ? [] : m.mine.filter((x) => x.picked || x.team).map((x) => {
		const base = { who: first(x.player), title: `${m.home_team} – ${m.away_team}`, under: [big(day(m.day)), m.time].filter(Boolean).join(', '), note: x.note }
		return x.picked ? { ...base, hint: 'is opgesteld', now: x.answer, tag: { yes: several() ? 'Speelt' : 'Je speelt', no: 'Kan toch niet' }, words: { yes: 'Oké, ik speel', no: 'Kan toch niet' }, ask: 'Bericht (mag leeg blijven)',
			put: async (v, note) => update(await api('POST', 'confirm', { match: m.id, player: x.player, ok: v === 'yes', note }), v === 'yes' ? 'Bevestigd.' : 'Doorgegeven aan wie de ploeg opstelt.') }
			: { ...base, now: x.reply, away: x.away, words: several() ? { yes: 'Kan spelen', maybe: 'Misschien', no: 'Kan niet' } : { yes: 'Ik kan', maybe: 'Misschien', no: 'Ik kan niet' }, tag: { no: 'Kan niet' }, ask: 'Bericht voor de kapitein (mag leeg blijven)',
				put: async (v, note) => update(await api('POST', 'available', { match: m.id, player: x.player, reply: v, note }), 'Doorgegeven.') }
	})
	const scoreTag = (m) => { if (!m.score) return null; const [a, b] = m.home ? m.score : [m.score[1], m.score[0]]; return h('span', { class: 'tag ' + (a > b ? '' : a < b ? 'off' : 'wait2') }, `${m.score.join('-')}${m.score_note ? ` ${m.score_note}` : ''}${m.going ? ' tussenstand' : ''}`) }
	const matchRow = (m) => {
		const list = matchAnswers(m), told = !several() && list.length === 1 && !list[0].now && (list[0].hint ? 'Je bent opgesteld. Kun je spelen?' : 'Kun je spelen?')
		return answers(row(date(m.day), `${m.home_team} – ${m.away_team}`, [m.time, told], scoreTag(m), () => matchSheet(m).catch((e) => say(e.message, true))), list)
	}
	const matchSheet = async (m) => {
		const got = await api('GET', `match/${m.id}`), l = got.lines
		const names = (side, at) => at.map((n) => side.find((x) => x.at === n)?.name).filter(Boolean).join(' en ') || '–'
		const REPLY = { yes: 'kan spelen', maybe: 'misschien', no: 'kan niet' }
		sheet(`${m.home_team} – ${m.away_team}`, [h('p', {}, [big(day(m.day)), m.time].filter(Boolean).join(', ')), m.score && h('div', {}, scoreTag(m)), m.note && h('p', { class: 'details' }, m.note), m.venue && !m.score && h('div', {}, h('h3', {}, 'Zaal'), h('p', {}, m.venue)),
			got.who.length > 0 && h('div', {}, h('h3', {}, got.who.some((x) => x.picked) ? 'Opstelling' : 'Ploeg'), h('ul', { class: 'plain' }, (got.who.some((x) => x.picked) ? got.who.filter((x) => x.picked) : got.who).map((x) => h('li', {}, [x.name, x.ranking, x.picked ? { yes: 'bevestigd', no: 'kan toch niet' }[x.answer] : REPLY[x.reply]].filter(Boolean).join(', '))))),
			more.rides(m, got),
			l && h('div', {}, h('h3', {}, 'Partijen'), h('ul', { class: 'games' }, l.games.map((g) => h('li', {}, h('div', {}, h('span', { class: g.hs > g.as ? 'win' : null }, names(l.home, g.h)), h('span', { class: g.as > g.hs ? 'win' : null }, names(l.away, g.a))), h('div', { class: 'sets' }, h('b', {}, `${g.hs}-${g.as}`), h('span', {}, g.sets.flatMap((x) => [h('i', {}, x), ' '])))))))])
	}

	// --- live ---
	const live = async () => {
		const box = h('div', { class: 'live' })
		let last = null
		const score = window.ttcScore(h, async (body) => { last = await api('POST', 'live', body); return last })
		const play = (m, g) => { const d = h('dialog', { 'aria-label': 'Tellen' }, h('div', {}, h('h2', {}, `Partij ${g.number}`), score.counter(m.id, g), h('button', { type: 'button', class: 'wide', onclick: () => d.close() }, 'Sluiten'))); d.addEventListener('close', () => { d.remove(); refresh().catch(() => {}) }); document.body.append(d); d.showModal() }
		const add = (m) => {
			const ours = h('input', { list: 'ours', maxlength: 120 }), theirs = h('input', { maxlength: 120 }), number = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 30, value: String(Math.max(0, ...m.games.map((g) => g.number)) + 1) })
			sheet('Partij starten', [h('label', {}, 'Partij', number), h('label', {}, 'Onze speler', ours), h('label', {}, 'Tegenstander', theirs), h('datalist', { id: 'ours' }, m.players.map((x) => h('option', { value: x })))], (close) => btn('Beginnen met tellen', async () => {
				if (!ours.value.trim()) throw new Error('Vul onze speler in.')
				if (m.games.some((g) => g.number === Number(number.value))) throw new Error('Deze partij bestaat al.')
				close(); play(m, { number: Number(number.value), ours: ours.value.trim(), theirs: theirs.value.trim(), best: 5, points: '', isNew: true })
			}, { class: 'main wide' }))
		}
		const fill = ({ matches }) => box.replaceChildren(...(matches.length ? matches.map((m) => h('section', {}, h('h3', {}, `${m.home_team} – ${m.away_team}`), h('p', { class: 'sc-score' }, score.total(m).join(' – ')), h('p', { class: 'small' }, score.source(m)),
			m.games.length > 0 && h('ul', { class: 'sc-list' }, m.games.map((g) => score.line(g, m.may && ((x) => btn('Tellen', async () => play(m, x)))))), m.may && btn('Partij starten', async () => add(m)))) : [h('p', {}, 'Er zijn vandaag geen wedstrijden.')]))
		const refresh = async () => fill(await api('GET', 'live'))
		await refresh()
		sheet('Live vandaag', box)
		const t = setInterval(() => { if (!box.isConnected) return clearInterval(t); if (!document.hidden && document.querySelectorAll('dialog').length === 1) refresh().catch(() => {}) }, 12000)
	}
	const myMatches = () => (me.competition?.teams || []).flatMap((t) => t.matches).filter((m) => m.mine.length && m.day >= today() && !m.score).filter((m, n, l) => l.findIndex((x) => x.id === m.id) === n)
	const playsToday = () => (me.competition?.teams || []).some((t) => t.matches.some((m) => m.day === today()))
	const liveCard = () => playsToday() && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, 'Wedstrijden vandaag'), h('span', {}, 'Volg de stand of tel mee')), btn('Live', live, { class: 'main', 'aria-label': 'Live bekijken' })))

	// --- what the trainer shares ---
	const line = (points) => {
		if (points.length < 2) return null
		const v = points.map((p) => p.points), lo = Math.min(...v), hi = Math.max(...v), at = points.map((p) => Date.parse(p.date)), W = 300, H = 60
		const xy = v.map((y, n) => `${(4 + (at[n] - at[0]) / (at[at.length - 1] - at[0] || 1) * (W - 8)).toFixed(1)},${(H - 6 - (y - lo) / (hi - lo || 1) * (H - 12)).toFixed(1)}`)
		const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), l = document.createElementNS(NS, 'polyline')
		s.setAttribute('viewBox', `0 0 ${W} ${H}`); s.setAttribute('class', 'points'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', `Van ${v[0]} naar ${v[v.length - 1]} punten`); l.setAttribute('points', xy.join(' ')); s.append(l)
		return s
	}
	const figures = window.ttcFigures(h)
	const TRAIN = { no: 'niet trainen', adapted: 'aangepast trainen', full: 'alles mag weer' }
	const openFigures = (p, text, wide) => btn(text, async () => { const d = await api('GET', `figures/${p.id}`); sheet(`Cijfers van ${p.first}`, figures.view(d, card, (title, body) => sheet(title, body))) }, { class: wide || null, 'aria-label': `Partijen, statistieken en duels van ${p.first}` })
	const figureCard = (p, named) => {
		const f = me.follow?.[p.id], now = f?.points[f.points.length - 1]
		if (!f || (!now && !f.figures)) return null
		return card((f.figures ? 'Cijfers' : 'Punten') + (named ? ` van ${p.first}` : ''), now && h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', { class: 'big' }, String(now.points)), h('span', {}, `punten bij de federatie, op ${full(now.date)}`))), now && line(f.points),
			f.figures && openFigures(p, 'Partijen, statistieken en duels', 'wide'))
	}
	/** The figures are only here, on the first page. */
	const shortFigures = () => {
		const all = me.people.filter((p) => me.follow?.[p.id]), now = (p) => me.follow[p.id].points.at(-1), seen = all.filter((p) => me.follow[p.id].short || me.follow[p.id].figures || now(p))
		if (!seen.length) return all.length && me.competition?.teams.length ? card('Cijfers', h('p', {}, `Er staat nog geen federatienummer op ${several() ? 'de ledenfiches' : 'je ledenfiche'}. Vraag het bestuur om dat in te vullen, dan verschijnen hier de partijen en statistieken.`)) : null
		if (seen.length > 1) return card('Cijfers', h('ul', { class: 'lines' }, seen.map((p) => { const s = me.follow[p.id].short; return row(null, p.first, [[s?.ranking, now(p) && `${now(p).points} punten`].filter(Boolean).join(', '), s ? `${s.won} van ${s.played} gewonnen${s.now ? ' dit seizoen' : ` in ${s.season}`}` : 'Nog geen partijen'], me.follow[p.id].figures ? openFigures(p, 'Bekijken') : null) })))
		if (!me.follow[seen[0].id].short) return figureCard(seen[0], several())
		const p = seen[0], s = me.follow[p.id].short, tile = (text, big1, under) => h('div', {}, h('span', {}, text), h('strong', {}, big1), under && h('span', {}, under))
		return card(null, h('div', { class: 'row head' }, h('h2', { class: 'text' }, 'Cijfers' + (several() ? ` van ${p.first}` : '')), openFigures(p, 'Alle cijfers', 'soft')),
			h('div', { class: 'short' }, s.ranking && tile('Klassement', s.ranking), now(p) && tile('Punten', String(now(p).points)), tile('Gewonnen', `${Math.round(100 * s.won / s.played)}%`, `${s.won} van ${s.played}${s.now ? '' : `, ${s.season}`}`)),
			h('div', { class: 'form' }, h('span', {}, s.last.length > 1 ? `Laatste ${s.last.length}` : 'Laatste'), s.last.map((g) => h('span', { class: 'tag' + (g.won ? '' : ' off'), title: `${day(g.day)}, ${g.name || 'onbekend'}` }, h('span', { class: 'fi-hide' }, `${g.won ? 'Gewonnen' : 'Verloren'} tegen ${g.name || 'onbekend'} `), g.sets ? g.sets.join('-') : g.won ? 'W' : 'V'))))
	}
	const ASPECTS = [['technique', 'Techniek'], ['physical', 'Fysiek'], ['mental', 'Mentaal'], ['behaviour', 'Gedrag']]
	/** How the player sees it; the trainer reads it. */
	const selfCard = (p, last) => {
		const open = () => {
			const chosen = Object.fromEntries(ASPECTS.map(([n]) => [n, null])), note = h('textarea', { rows: 3, maxlength: 1000 })
			const scale = ([n, text]) => { const b = [1, 2, 3, 4, 5].map((v) => h('button', { type: 'button', 'aria-pressed': 'false', 'aria-label': `${text}: ${v} op 5`, onclick: () => { chosen[n] = chosen[n] === v ? null : v; b.forEach((x, i) => x.setAttribute('aria-pressed', String(chosen[n] === i + 1))) } }, String(v))); return h('div', {}, h('h3', {}, text), h('div', { class: 'scale' }, b)) }
			sheet(`Hoe ${several() ? `ziet ${p.first}` : 'zie jij'} het?`, [h('p', {}, '1 is nog moeilijk, 5 gaat heel goed. Je trainers lezen dit.'), ASPECTS.map(scale), h('label', {}, 'Waar wil je aan werken?', note)], (close) => btn('Bewaren', async () => { update(await api('POST', 'self', { player: p.id, values: { ...chosen, note: note.value } }), 'Doorgegeven aan de trainers.'); close() }, { class: 'main wide' }))
		}
		return card(several() ? `Hoe ziet ${p.first} het zelf?` : 'Hoe zie jij het?', last.day ? [h('p', { class: 'small' }, `Ingevuld op ${full(last.day)}`), h('dl', { class: 'marks' }, ASPECTS.filter(([n]) => last[n]).map(([n, t]) => h('div', {}, h('dt', {}, t), h('dd', { 'aria-label': `${last[n]} op 5` }, '●'.repeat(last[n]) + '○'.repeat(5 - last[n]))))), last.note && h('p', { class: 'details' }, last.note)] : h('p', {}, 'Geef jezelf een cijfer en zeg waar je aan wilt werken. Je trainers lezen het.'), btn(last.day ? 'Opnieuw invullen' : 'Invullen', async () => open()))
	}
	const followCards = (p) => {
		const f = me.follow?.[p.id]
		if (!f) return []
		return [
			f.injuries.length > 0 && card('Blessure', h('ul', {}, f.injuries.map((i) => row(null, i.what, [`Sinds ${full(i.start_date)}, ${TRAIN[i.training]}`, i.expected_return && `Verwacht terug op ${full(i.expected_return)}`]))), h('p', { class: 'small' }, 'Klopt dit niet meer, of wil je niet dat de club dit bijhoudt? Zeg het aan je trainer.')),
			f.goals.length > 0 && card('Doelen', h('ul', {}, f.goals.map((g) => row(null, g.title, [g.note, g.target_date && `Tegen ${full(g.target_date)}`], g.status === 'achieved' ? h('span', { class: 'tag' }, 'Gehaald') : null)))),
			f.tests?.length > 0 && card('Fysieke testen', h('ul', {}, f.tests.map((t) => { const a = t.list.at(-1), b = t.list.at(-2), n = (v) => Number(v.value.replace(',', '.')), unit = t.unit ? ` ${t.unit}` : ''; return row(null, t.name, [`${a.value}${unit} op ${full(a.day)}`, b && `Vorige keer ${b.value}${unit}`], b && n(a) !== n(b) && (n(a) > n(b)) !== t.lower ? h('span', { class: 'tag' }, 'Beter') : null) }))),
			f.self && selfCard(p, f.self),
			...f.assessments.slice(0, 3).map((a) => card(`Van je trainer, ${full(a.day)}`, h('dl', { class: 'marks' }, ASPECTS.filter(([n]) => a[n]).map(([n, t]) => h('div', {}, h('dt', {}, t), h('dd', { 'aria-label': `${a[n]} op 5` }, '●'.repeat(a[n]) + '○'.repeat(5 - a[n]))))),
				a.strengths && h('div', {}, h('h3', {}, 'Wat gaat goed?'), h('p', { class: 'details' }, a.strengths)), a.next && h('div', {}, h('h3', {}, 'Waar werken we aan?'), h('p', { class: 'details' }, a.next)), a.author && h('p', { class: 'small' }, a.author)))].filter(Boolean)
	}

	// --- chat ---
	const talk = window.ttcTalk({ h, api, say, options: (title, acts) => { const close = sheet(title, acts.map(([text, f]) => btn(text, async () => { await f(); close() }, { class: 'wide' }))) }, form: (title, body, text, f) => sheet(title, body, (close) => btn(text, async () => { await f(); close() }, { class: 'main wide' })) })
	const count = (n) => { if (me && me.chat !== null && me.chat !== n) { me.chat = n; const b = document.querySelector('nav .new'); if (b) { b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n } } }
	const openRoom = (id) => { page = 'chat'; room = id; draw(); scrollTo(0, 0) }
	const chats = () => {
		const list = h('div', {}, h('p', {}, 'Laden…'))
		const fill = async () => {
			const got = (await api('GET', 'chat')).chats
			count(got.reduce((t, c) => t + c.unread, 0))
			list.replaceChildren(got.length ? talk.list(got, openRoom) : h('p', {}, 'Je zit nog in geen groep of ploeg.'))
		}
		fill().catch((e) => { if (!e.out) list.replaceChildren(h('p', {}, e.message)) })
		const t = setInterval(() => { if (!list.isConnected) return clearInterval(t); if (!document.hidden) fill().catch(() => {}) }, 15000)
		return [card(null, list), btn('Nieuw gesprek', async () => { const got = await api('GET', 'chat/start'); const close = sheet('Nieuw gesprek', talk.people(got.with, (id) => { close(); openRoom(id) })) })]
	}
	const roomView = () => {
		const title = h('h1', {}, ' '), sub = h('p', {}, ''), more = h('button', { type: 'button', class: 'info', 'aria-label': 'Over dit gesprek' }, 'Info')
		const box = talk.view(room, (m, again) => {
			title.textContent = m.title
			sub.textContent = m.sub || ''
			more.onclick = () => {
				const set = async (v, text) => { await api('POST', 'chat/set', { chat: room, ...v }); await again(); say(text); close() }
				const close = sheet(m.title, [h('p', {}, m.readers), h('p', { class: 'small' }, 'Tik op een bericht om het te melden aan het bestuur. Berichten verdwijnen na een jaar.'),
					btn(m.muted ? 'Meldingen weer aan' : 'Geen meldingen van dit gesprek', async () => set({ muted: !m.muted }, 'Bewaard.'), { class: 'wide' }),
					m.kind === 'm' && m.stopped !== 'other' && btn(m.stopped ? 'Gesprek weer openen' : 'Gesprek stoppen', async () => set({ stopped: !m.stopped }, m.stopped ? 'Het gesprek is weer open.' : 'Gestopt. Niemand kan hier nog schrijven.'), { class: 'wide' })])
			}
		})
		return [h('header', { class: 'top room' }, h('button', { type: 'button', class: 'back', 'aria-label': 'Terug naar de gesprekken', onclick: () => { room = null; load().catch(() => {}); draw() } }, '‹'), h('div', {}, title, sub), more), box]
	}

	// --- messages on this phone ---
	const SUPPORT = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
	const worker = () => navigator.serviceWorker.register(set.base + '/sw.js', { scope: set.base })
	const same = (a, key) => a && btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === key
	const pushOn = async () => {
		if (await Notification.requestPermission() !== 'granted') throw new Error('Je toestel laat geen meldingen toe. Zet ze aan bij de instellingen van je toestel, bij deze app of website.')
		const reg = await worker()
		await new Promise((ok) => { const w = reg.active ? null : reg.installing || reg.waiting; if (!w) return ok(); w.addEventListener('statechange', () => { if (w.state === 'activated') ok() }) })
		let s = await reg.pushManager.getSubscription()
		if (s && !same(s.options.applicationServerKey, me.push.key)) { await s.unsubscribe(); s = null }
		s = s || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: me.push.key })
		const j = s.toJSON()
		update(await api('POST', 'push', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }), 'Meldingen staan aan op dit toestel.')
	}
	const pushOff = async () => {
		const s = SUPPORT && await (await navigator.serviceWorker.getRegistration(set.base))?.pushManager.getSubscription()
		await s?.unsubscribe()
		update(await api('POST', 'push/off'), 'Meldingen staan uit op dit toestel.')
	}
	const ABOUT = 'Je krijgt een bericht bij een afgelaste training, als je opgesteld staat, als de club helpers zoekt en bij nieuwe chatberichten.'
	const pushCard = () => {
		const ios = /iPhone|iPad/.test(navigator.userAgent)
		if (!SUPPORT) return card('Meldingen', h('p', {}, ios ? 'Zet je club eerst op je beginscherm: tik in Safari op Delen en kies “Zet op beginscherm”. Open ze dan daar en zet hier de meldingen aan. Je iPhone moet iOS 16.4 of nieuwer hebben.' : 'Deze browser kan geen meldingen tonen.'))
		return card('Meldingen', h('p', {}, me.push.on ? 'Staan aan op dit toestel. ' + ABOUT : ABOUT), me.push.on ? btn('Meldingen uitzetten', pushOff) : btn('Meldingen aanzetten', pushOn, { class: 'main' }))
	}
	const pushHint = () => SUPPORT && !me.push.on && Notification.permission === 'default' && !localStorage.getItem('ttc-mijn-push') && card('Meldingen op dit toestel', h('p', {}, ABOUT), h('div', { class: 'row' }, btn('Aanzetten', pushOn, { class: 'main' }), btn('Nu niet', async () => { localStorage.setItem('ttc-mijn-push', '1'); draw() })))
	// The phone can change its address by itself; tell the club the new one.
	const pushSame = async () => {
		if (!SUPPORT || !me.push.on || Notification.permission !== 'granted') return
		const s = await (await worker()).pushManager.getSubscription(), j = s?.toJSON()
		if (j && localStorage.getItem('ttc-mijn-at') !== j.endpoint) { await api('POST', 'push', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }); localStorage.setItem('ttc-mijn-at', j.endpoint) }
	}
	/** Where a message or a link goes: "chat=…" or "page=…". */
	const jump = (at) => {
		const q = new URLSearchParams(at), to = q.get('page')
		if (q.get('chat') && me.chat !== null) return openRoom(q.get('chat'))
		const event = q.get('help') && me.help.find((e) => e.id === q.get('help'))
		if (event) { page = 'start'; room = null; draw(); return helpers(event) }
		if (to && Object.hasOwn(PAGES, to)) { page = to; if (to === 'card') own = 'claims'; if (to === 'club') page = 'more'; room = null; draw(); scrollTo(0, 0) }
	}
	if (SUPPORT) navigator.serviceWorker.addEventListener('message', (e) => { if (me && e.data?.at) load().then(() => jump(e.data.at)).catch(() => {}) })

	// --- pages ---
	const todo = () => {
		const out = []
		for (const p of me.people) {
			for (const f of p.fees.filter((x) => x.open && x.left > 0)) out.push(row(null, `Lidgeld ${several() ? `van ${p.first}` : f.season}`, `${f.name}, ${euro(f.left)}${f.due ? `, tegen ${full(f.due)}` : ''}`, btn('Betalen', async () => pay(p, f), { class: 'main' })))
			const photo = p.decides && p.consents.find((c) => c.name === 'consent_photo' && !c.value)
			if (photo) out.push(row(null, several() ? `Mogen foto’s van ${p.first} op de website?` : 'Mogen er foto’s van jou op de website?', 'Je kunt dit altijd wijzigen.', yesNo(p, photo)))
		}
		return out
	}
	const yesNo = (p, c) => h('div', { class: 'pick' }, [['yes', 'Ja'], ['no', 'Nee']].map(([v, t]) => btn(t, async () => update(await api('POST', 'consent', { player: p.id, name: c.name, value: v }), 'Bewaard.'), { 'aria-pressed': String(c.value === v), 'aria-label': `${c.text}, ${p.first}: ${t}` })))
	const agendaRow = (a) => {
		const under = [hours(a.start, a.end), a.location].filter(Boolean).join(', '), week = a.weeks && (a.weeks === 1 ? 'Elke week' : `Om de ${a.weeks} weken`), long = a.until && a.until !== a.day && `Tot ${day(a.until, { day: 'numeric', month: 'long' })}`, left = a.signup && places(a.signup)
		const r = row(date(a.day), a.title, [long, under, week, left], null, a.rows ? () => helpers(a) : (a.details || a.signup) && (() => sheet(a.title, [h('p', {}, [whenOf(a), a.location].filter(Boolean).join(', ')), a.details && h('p', { class: 'details' }, a.details), left && h('p', { class: 'small' }, left)])))
		if (a.rows) r.append(btn(me.canHelp ? 'Helpen' : 'Taken', async () => helpers(a), { 'aria-label': `${a.title}: ${me.canHelp ? 'helpen' : 'taken bekijken'}` }))
		else if (a.signup) { const s = signButtons(a); if (s?.childElementCount) { if (several()) s.classList.add('under'); r.append(s) } }
		return r
	}
	/** What is ahead, in blocks of a week and later of a month. */
	const blocks = (all) => {
		const now = today(), at = (n) => new Date(Date.parse(now + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), rest = (7 - new Date(now + 'T00:00:00Z').getUTCDay()) % 7
		const name = (d) => d <= at(rest) ? 'Deze week' : d <= at(rest + 7) ? 'Volgende week' : big(day(d, d.slice(0, 4) === now.slice(0, 4) ? { month: 'long' } : { month: 'long', year: 'numeric' }))
		const out = new Map()
		for (const [d, el] of all) { const n = name(d); out.set(n, [...(out.get(n) || []), el]) }
		return [...out].map(([n, list]) => card(n, h('ul', { class: 'lines' }, list.map((f) => f()))))
	}
	/** The agenda in the calendar of the phone: a secret address that the calendar reads by itself. */
	const calendarCard = () => card('In je eigen agenda', h('p', {}, 'Zet trainingen, wedstrijden en activiteiten in de agenda van je telefoon of computer. Wijzigingen komen vanzelf mee.'), btn('In mijn agenda zetten', async () => {
		const show = ({ url }) => {
			const at = url.replace(/^https?:/, 'webcal:')
			const close = sheet('In je eigen agenda', [h('h3', {}, 'iPhone, iPad of Mac'), h('a', { class: 'button main wide', href: at }, 'Openen in Agenda'), h('p', { class: 'small' }, 'Kies daarna “Abonneer” of “Voeg toe”.'), h('h3', {}, 'Google Agenda (Android)'), h('p', { class: 'small' }, 'Open calendar.google.com op een computer. Kies bij “Andere agenda’s” het plusteken en dan “Via URL”. Plak dit adres. Google leest het enkele keren per dag opnieuw.'), h('div', { class: 'row' }, h('span', { class: 'text address' }, url), copy(url)),
				h('p', { class: 'small' }, 'Dit adres is alleen voor jou. Wie het heeft, ziet jullie agenda. Heb je het per ongeluk gedeeld? Maak dan een nieuw adres. Het oude stopt meteen.')], () => btn('Nieuw adres maken', async () => { const got = await api('POST', 'calendar'); close(); show(got); say('Het oude adres werkt niet meer.') }, { class: 'wide' }))
		}
		show(await api('GET', 'calendar'))
	}))
	const install = () => {
		if (matchMedia('(display-mode: standalone)').matches || navigator.standalone || localStorage.getItem('ttc-mijn-hint')) return null
		const ios = /iPhone|iPad/.test(navigator.userAgent), android = /Android/.test(navigator.userAgent)
		if (!ios && !android) return null
		return card('Zet je club op je beginscherm', h('p', {}, ios ? 'Tik onderaan in Safari op Delen en kies “Zet op beginscherm”. Open de app dan daar en meld je nog één keer aan. ' + (set.mails ? 'Vraag daarvoor een nieuwe code.' : 'De code van het bestuur werkt op drie toestellen.') : 'Open het menu van je browser en kies “Toevoegen aan startscherm”.'),
			btn('Begrepen', async () => { localStorage.setItem('ttc-mijn-hint', '1'); draw() }))
	}
	const PAGES = {
		start: ['Start', () => {
			const jobs = [...todo(), ...club.todo()], help = me.help.filter((e) => e.rows.some((r) => r.left > 0)), calls = me.help.filter((e) => me.calls[e.id] && me.people.some((p) => !me.calls[e.id].mine[p.id]))
			const next = [...me.agenda.map((a) => [a.day, a.start, () => agendaRow(a)]), ...me.trainings.map((t) => [t.day, t.start, () => trainingRow(t)]), ...myMatches().map((m) => [m.day, m.time, () => matchRow(m)])]
				.sort((a, b) => a[0].localeCompare(b[0]) || String(a[1] || '').localeCompare(String(b[1] || ''))).slice(0, 5)
			return [
				liveCard(), shortFigures(),
				me.chat > 0 && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, me.chat === 1 ? '1 nieuw chatbericht' : `${me.chat} nieuwe chatberichten`)), btn('Lezen', async () => { page = 'chat'; room = null; draw() }, { class: 'main' }))),
				pushHint(),
				jobs.length > 0 && card('Nog te doen', h('ul', {}, jobs)),
				...calls.map((e) => card(`Helpers gezocht: ${e.title}`, h('p', { class: 'small' }, big(day(e.day))), more.call(e))),
				...more.orders(),
				card('Binnenkort', next.length ? h('ul', { class: 'lines' }, next.map((x) => x[2]())) : h('p', {}, 'Er staat nog niets op de agenda.')),
				help.length > 0 && card('Helpers gezocht', h('ul', {}, help.map((e) => row(date(e.day), e.title, `Nog ${e.rows.reduce((t, r) => t + r.left, 0)} plaatsen vrij`, btn('Bekijken', async () => helpers(e)))))),
				!jobs.length && me.people.some((p) => p.fees.length) && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, 'Lidgeld')), h('span', { class: 'tag' }, 'Betaald'))),
				install()]
		}, () => me.hello ? `Dag ${me.hello}` : 'Welkom'],
		agenda: ['Agenda', () => {
			const all = [...[...me.agenda, ...me.help].map((a) => [a.day, a.start, () => agendaRow(a)]), ...me.trainings.map((t) => [t.day, t.start, () => trainingRow(t)]), ...myMatches().map((m) => [m.day, m.time, () => matchRow(m)])]
				.sort((a, b) => a[0].localeCompare(b[0]) || String(a[1] || '').localeCompare(String(b[1] || ''))).map((x) => [x[0], x[2]])
			return [more.away(), ...(all.length ? blocks(all) : [card(null, h('p', {}, 'Er staat nog niets op de agenda.'))]), calendarCard()]
		}, () => 'Agenda'],
		sport: ['Competitie', () => {
			const teams = me.competition.teams, t = teams.find((x) => x.id === team) || teams[0]
			const next = t.matches.filter((m) => !m.score && m.day >= today()), done = t.matches.filter((m) => m.score).reverse()
			const more = (list, f) => [h('ul', { class: 'lines' }, list.slice(0, 5).map(f)), list.length > 5 && h('details', {}, h('summary', {}, `Alle ${list.length} tonen`), h('ul', { class: 'more lines' }, list.slice(5).map(f)))]
			return [liveCard(),
				teams.length > 1 && h('label', {}, 'Ploeg', (() => { const s = h('select', { onchange: (e) => { team = e.target.value; draw() } }, teams.map((x) => h('option', { value: x.id }, `Ploeg ${x.name}${x.mine ? ' (jouw ploeg)' : ''}, ${x.division}`))); s.value = t.id; return s })()),
				card('Volgende wedstrijden', next.length ? more(next, (m) => matchRow(m)) : h('p', {}, 'Er zijn geen wedstrijden meer gepland.')),
				done.length > 0 && card('Uitslagen', more(done, (m) => matchRow(m))),
				t.table.length > 0 && card('Stand', h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Ploeg'), h('th', {}, 'Gesp.'), h('th', {}, 'Ptn.'))), h('tbody', {}, t.table.map((r) => h('tr', { class: r.ours ? 'ours' : null }, h('td', {}, String(r.pos)), h('td', {}, r.team), h('td', {}, String(r.played)), h('td', {}, String(r.points))))))),
				h('p', { class: 'small' }, 'Kalender, uitslagen en stand komen van de tafeltennisfederatie (VTTL).')]
		}, () => 'Competitie'],
		chat: ['Chat', chats, () => 'Chat'],
		more: ['Meer', () => {
			const line = (k, text, right, to) => h('li', {}, h('button', { type: 'button', class: 'go', onclick: to }, icon(k), h('span', {}, text), right && h('small', {}, right), h('i', { 'aria-hidden': 'true' }, '›')))
			const parts = club.parts()
			return [parts.length > 0 && card('In de club', h('ul', { class: 'menu' }, parts.map(([id, text, right]) => line(id, text, right, () => { club.show(id); under('club') })))),
				card(several() ? 'Jullie gegevens' : 'Jouw gegevens', h('ul', { class: 'menu' }, Object.entries(OWN).filter(([, x]) => !x[3] || x[3]()).map(([id, [text, , right, , pic]]) => line(pic, text, right?.(), () => { own = id; under('card') }))))]
		}, () => 'Meer'],
		club: ['Meer', club.body, () => club.title()],
		card: ['Meer', () => OWN[own][1](person()), () => OWN[own][0]],
	}
	// The pages under "Meer": name, what it shows, what the menu says beside it, when it is there, sign.
	const OWN = {
		me: ['Gegevens', (p) => {
			const c = p.card, fact = (a, b) => b && h('div', {}, h('dt', {}, a), h('dd', {}, b))
			const edit = async () => {
				const inputs = { mobile: h('input', { type: 'tel', autocomplete: 'tel', maxlength: 40 }), phone: h('input', { type: 'tel', maxlength: 40 }), address: h('input', { autocomplete: 'street-address', maxlength: 200 }), postcode: h('input', { autocomplete: 'postal-code', inputmode: 'numeric', maxlength: 12 }), city: h('input', { autocomplete: 'address-level2', maxlength: 100 }) }
				for (const [k, i] of Object.entries(inputs)) i.value = c[k] || ''
				sheet(`Gegevens van ${p.first}`, [h('label', {}, 'Gsm', inputs.mobile), h('label', {}, 'Telefoon', inputs.phone), h('label', {}, 'Straat en nummer', inputs.address), h('div', { class: 'two' }, h('label', {}, 'Postcode', inputs.postcode), h('label', {}, 'Gemeente', inputs.city))],
					(close) => btn('Bewaren', async () => { update(await api('POST', 'card', { player: p.id, values: Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])) }), 'Bewaard.'); close() }, { class: 'main wide' }))
			}
			const contact = [fact('Gsm', c.mobile), fact('Telefoon', c.phone), fact('Adres', [c.address, [c.postcode, c.city].filter(Boolean).join(' ')].filter(Boolean).join('\n')), fact('E-mailadres', p.email.join('\n'))].filter(Boolean)
			return [
				card('Contact', contact.length ? h('dl', {}, contact) : h('p', {}, 'Nog niets ingevuld.'), btn('Wijzigen', edit), h('p', { class: 'small' }, 'Een ander e-mailadres? Geef het door aan het bestuur, want daarmee meld je je aan.')),
				card('Speler', h('dl', {}, fact('Geboortedatum', p.birth_date && full(p.birth_date)), fact('Statuut', p.membership), fact('Klassement', p.ranking), fact('Federatienummer', p.number)), h('p', { class: 'small' }, 'Klopt er iets niet? Laat het weten aan het bestuur.')),
				card('Toestemmingen', p.decides ? h('ul', {}, p.consents.map((x) => row(null, x.text, null, yesNo(p, x)))) : h('p', {}, p.minor ? 'Voor een minderjarig lid kiest een ouder of voogd. Staat je e-mailadres nog niet bij de ouders? Vraag het aan het bestuur.' : `${p.first} is meerderjarig en kiest dit zelf.`))]
		}, null, null, 'card'],
		fee: ['Lidgeld', (p) => [card(null, p.fees.length ? h('ul', {}, p.fees.map((f) => row(null, `${f.name} ${f.season}`, [euro(f.amount), f.paid_on && `betaald op ${full(f.paid_on)}`], f.open && f.left > 0 ? btn('Betalen', async () => pay(p, f), { class: 'main' }) : [h('span', { class: 'tag' }, 'Betaald'), more.attest(f)]))) : h('p', {}, 'Er is geen lidgeld aangerekend.'), me.attest && p.fees.some((f) => !f.open) && h('p', { class: 'small' }, 'Met het attest vraag je een tegemoetkoming aan bij je ziekenfonds.'))], () => { const left = me.people.flatMap((p) => p.fees).reduce((t, f) => t + (f.open ? Math.max(0, f.left) : 0), 0); return left > 0 ? `${euro(left)} te betalen` : me.people.some((p) => p.fees.length) ? 'Betaald' : '' }, null, 'fee'],
		claims: ['Onkostennota’s', () => [more.claims()], null, () => !!more.claims(), 'claims'],
		follow: ['Van je trainer', (p) => { const list = followCards(p); return list.length ? list : [card(null, h('p', {}, 'Er staat nog niets.'))] }, null, () => me.people.some((p) => followCards(p).length), 'follow'],
		device: ['Meldingen en toestellen', () => [
				pushCard(),
				card('Dit toestel', h('p', {}, 'Je blijft op dit toestel aangemeld.'), h('div', { class: 'row' }, btn('Nog een toestel aanmelden', async () => {
					const { code } = await api('POST', 'again')
					sheet('Nog een toestel aanmelden', [h('p', {}, 'Open op het andere toestel dit adres en geef de code in. De code werkt 30 minuten.'), h('p', {}, h('strong', {}, location.origin + location.pathname)), h('p', { style: 'font-size:30px;font-weight:700;letter-spacing:2px' }, code)])
				}), set.coaches && !set.trainer && btn('Ook trainer?', async () => another()), btn('Afmelden', async () => { await api('POST', 'out'); stay(true); me = null; if (!set.trainer) return door(); role = 'trainer'; if (!coach.ready()) await coach.load(); draw() })))], () => SUPPORT ? me.push.on ? 'Aan' : 'Uit' : '', null, 'device'],
	}
	let own = 'me'
	const person = () => me.people.find((x) => x.id === who) || me.people[0]
	/** A page under "Meer". The back button of the phone goes to the menu again. */
	const under = (to) => { history.pushState({ under: true }, ''); page = to; draw(); scrollTo(0, 0) }
	addEventListener('popstate', () => { if (role === 'trainer' && coach.back()) { draw(); return scrollTo(0, 0) } if (me && ['club', 'card'].includes(page)) { page = 'more'; draw(); scrollTo(0, 0) } })
	const draw = () => {
		if (role === 'trainer') {
			document.body.classList.remove('talking')
			const y = scrollY, up = () => { if (history.state?.under) history.back(); else { coach.back(); draw(); scrollTo(0, 0) } }
			box.replaceChildren(h('header', { class: 'top' }, coach.under() ? h('button', { type: 'button', class: 'up', onclick: up }, '‹ Terug') : roles(), h('p', {}, coach.sub()), h('h1', {}, coach.title())), h('main', {}, coach.body()))
			return scrollTo(0, y)
		}
		if (page === 'chat' && me.chat === null) page = 'start'
		if (page === 'club' && !club.any()) page = 'more'
		if (page === 'sport' && !me.competition?.teams.length) page = 'start'
		if (page !== 'chat') room = null
		document.body.classList.toggle('talking', !!room)
		if (room) return box.replaceChildren(...roomView())
		const [, body, title] = PAGES[page]
		const p = person(), low = ['club', 'card'].includes(page)
		const y = scrollY
		box.replaceChildren(
			h('header', { class: 'top' }, !low && roles(), low ? h('button', { type: 'button', class: 'up', onclick: () => { if (history.state?.under) history.back(); else { page = 'more'; draw(); scrollTo(0, 0) } } }, '‹ Meer') : h('p', {}, page === 'start' ? big(day(today())) : me.club), h('h1', {}, title()), page === 'card' && ['me', 'fee', 'follow'].includes(own) && several() && h('div', { class: 'who' }, me.people.map((x) => h('button', { type: 'button', 'aria-pressed': String(x === p), onclick: () => { who = x.id; draw() } }, x.first)))),
			h('main', {}, body().filter(Boolean)),
			h('nav', { 'aria-label': 'Menu' }, Object.entries(PAGES).filter(([k]) => !['club', 'card'].includes(k) && (k !== 'sport' || me.competition?.teams.length) && (k !== 'chat' || me.chat !== null)).map(([k, [text]]) => h('button', { type: 'button', 'aria-current': page === k || (low && k === 'more') ? 'page' : null, onclick: () => { page = k; draw(); scrollTo(0, 0) } }, h('span', {}, icon(k), k === 'chat' && h('b', { class: 'new', hidden: !me.chat }, me.chat > 99 ? '99+' : String(me.chat))), text))))
		scrollTo(0, y)
	}
	const load = async () => { me = await api('GET', 'me'); if (!room && role === 'me') draw() }
	const failed = (e) => { if (!e.out) box.replaceChildren(h('div', { class: 'wait' }, h('p', {}, e.message), h('p', { style: 'margin-top:16px' }, btn('Opnieuw', begin)))) }
	/** Opens what someone is on this phone: the own page, else that of the trainer, else the board; else the door. */
	const begin = async () => {
		const at = location.hash.slice(1), code = new URLSearchParams(at).get('code')
		try { me = await api('GET', 'me', undefined, true) } catch (e) { if (!e.out && set.open) return failed(e) }
		if (set.account && !code && !stay() && (!me || !set.trainer)) await enterAs().catch(() => {})
		try {
			if (code) { await (me || set.trainer ? enter(code).catch((e) => { history.replaceState(null, '', location.pathname); say(e.message, true) }) : door()); if (!me && !set.trainer) return }
			else if (set.trainer && (!me || at === 'trainer')) { await coach.load(); role = 'trainer'; history.replaceState(null, '', location.pathname); return draw() }
			if (role === 'trainer') return
			if (!me) return set.staff && at !== 'lid' ? location.replace(set.board) : door()
		} catch (e) { return failed(e) }
		draw()
		if (at && !code) { history.replaceState(null, '', location.pathname); jump(at) }
		pushSame().catch(() => {})
	}
	begin()
	// Back after a while: show what changed meanwhile, but never under someone's hands.
	document.addEventListener('visibilitychange', () => { if (document.hidden || document.querySelector('dialog')) return; if (role === 'trainer') coach.load().then(draw).catch(() => {}); else if (me) load().catch(() => {}) })
})()
