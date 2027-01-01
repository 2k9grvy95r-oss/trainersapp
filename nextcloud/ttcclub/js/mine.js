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
	/**
	 * The own page as it was last time stands on this phone (at most a month), so that opening shows it at once, also in a hall without internet.
	 * Address, injuries, assessments and expenses are left out. Signing out clears it.
	 */
	const HELD = 'ttc-me'
	const hold = (x) => {
		try {
			if (!x) { localStorage.removeItem(HELD); if (!coach.kept()) window.ttcPack.drop('ttc-page'); return }
			const { claims, follow, ...rest } = x
			localStorage.setItem(HELD, JSON.stringify({ at: Date.now(), me: { ...rest, claims: null, follow: {}, people: x.people.map((p) => ({ ...p, card: null, birth_date: null })) } }))
		} catch { /* no room: then it is fetched each time */ }
	}
	const held = () => { try { const x = JSON.parse(localStorage.getItem(HELD)); return x && Date.now() - x.at < 30 * 86400000 ? x : null } catch { return null } }
	let since = 0 // when what is shown was fetched, as long as the club itself did not answer
	let last = null // the last answer with its mark: then the club only says that nothing changed
	const api = async (method, path, body, quiet) => {
		let res
		try {
			res = await fetch(set.base + '/api/' + path, { method, headers: { 'X-Mijn': '1', 'Content-Type': 'application/json', Accept: 'application/json', ...(path === 'me' && last?.me === me && me ? { 'X-Club-Tag': last.tag } : {}) }, credentials: 'same-origin', body: body && JSON.stringify(body),
				// In a hall with hardly any internet a trainer goes on with what is on the phone.
				signal: (coach.kept() || since) && /^(me|trainer)/.test(path) ? AbortSignal.timeout?.(['me', 'trainer'].includes(path) ? 8000 : 20000) : undefined })
		} catch { throw Object.assign(new Error($t('Geen verbinding. Probeer opnieuw.')), { offline: true }) }
		const json = await res.json().catch(() => null)
		if (res.status === 401 && path.startsWith('trainer')) { coach.clear(); set.trainer = ''; if (me) me.trainer = false; role = 'me'; me ? draw() : door(); throw Object.assign(new Error($t('Meld je opnieuw aan als trainer.')), { out: true }) }
		if (res.status === 401) hold(null)
		if (res.status === 401 && quiet) throw Object.assign(new Error(), { out: true })
		if (res.status === 401) { me = null; door(); throw Object.assign(new Error($t('Meld je opnieuw aan.')), { out: true }) }
		if (res.status === 429) throw new Error($t('Dat waren veel pogingen. Wacht enkele minuten en probeer opnieuw.'))
		if (!res.ok || !json) throw Object.assign(new Error($tx(json?.error) || $t('Dat lukte niet. Probeer opnieuw.')), { status: res.status })
		if (path !== 'me' || method !== 'GET') return json
		since = 0
		if (json.same === true) return me
		last = { tag: res.headers.get('X-Club-Tag'), me: json }
		hold(json)
		return json
	}
	const euro = (c) => new Intl.NumberFormat($loc, { style: 'currency', currency: 'EUR' }).format(c / 100)
	const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat($loc, { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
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
		const d = h('dialog', { 'aria-label': title }, h('div', {}, h('h2', {}, title), body, act?.(close), h('button', { type: 'button', class: 'wide', onclick: close }, $t('Sluiten'))))
		d.addEventListener('close', () => d.remove())
		d.addEventListener('click', (e) => { if (e.target === d) close() })
		document.body.append(d)
		d.showModal()
		return close
	}
	const copy = (text) => btn($t('Kopiëren'), async () => {
		try { await navigator.clipboard.writeText(text) } catch { throw new Error($t('Kopiëren lukt niet op dit toestel. Hou je vinger op de tekst.')) }
		say($t('Gekopieerd.'))
	}, { 'aria-label': $t('Kopieer ') + text })
	const update = (next, text) => { me = next; hold(next); draw(); if (text) say(text) }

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
	const another = () => { const input = h('input', { class: 'code', maxlength: 12, autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false', placeholder: $t('XXXX-XXXX') }); sheet($t('Nog een code ingeven'), [h('p', {}, $t('Ben je lid of ouder en ook trainer? Geef hier de andere code in. Je wisselt dan bovenaan.')), h('label', {}, $t('Je code'), input)], (close) => btn($t('Aanmelden'), async () => { await enter(input.value); close() }, { class: 'main wide' })) }
	/** Who is more than one thing here changes at the top. The board works in Club itself, with the account of Nextcloud. */
	const wasStaff = () => { try { return localStorage.getItem('ttc-staff') === '1' } catch { return false } }
	/** For who is in as something else already: signs in to Nextcloud on this phone; then the board is in the switch at the top. */
	const board = () => !set.staff && !wasStaff() && h('a', { class: 'button', href: set.board }, $t('Ook bestuurslid?'))
	const roles = () => {
		const all = [me && ['me', $t('Mijn club')], (set.trainer || me?.trainer) && ['trainer', $t('Trainer')], (set.staff || wasStaff()) && ['staff', $t('Beheer')]].filter(Boolean)
		try { localStorage.setItem('ttc-app', JSON.stringify(all.map((x) => x[0]))) } catch { /* only this visit */ }
		return all.length < 2 ? null : h('div', { class: 'roles', role: 'group', 'aria-label': $t('Wat wil je zien?') }, all.map(([k, text]) => k === 'staff' ? h('a', { href: set.board }, text)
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
		if (!set.open && !set.coaches) form = h('p', {}, $t('De toegang voor leden staat nog niet open. Vraag het aan het bestuur.'))
		else if (step === 'mail' && set.open) {
			const input = h('input', { type: 'email', required: true, autocomplete: 'email', value: mail })
			const [err, b, go] = send($t('Stuur mij een code'), async () => { await api('POST', 'code', { email: input.value }); door('sent', input.value) })
			form = h('form', { onsubmit: go }, h('label', {}, $t('Je e-mailadres bij de club'), input), err, b, h('button', { type: 'button', class: 'link', onclick: () => door('code') }, $t('Ik heb al een code')))
		} else {
			const input = h('input', { class: 'code', required: true, maxlength: 12, autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false', placeholder: $t('XXXX-XXXX'), value: given })
			const [err, b, go] = send($t('Aanmelden'), async () => {
				await enter(input.value)
			})
			form = h('form', { onsubmit: go }, step === 'sent' && h('p', {}, $t`Hoort ${mail} bij een lid of ouder, dan krijg je zo een e-mail met je code. Kijk ook bij de ongewenste e-mails.`),
				h('label', {}, step === 'sent' ? $t('De code uit je mailbox') : $t('Je code'), input), err, b,
				set.mails && set.open ? h('button', { type: 'button', class: 'link', onclick: () => { history.replaceState(null, '', location.pathname); door('mail', mail) } }, $t('Stuur mij een code')) : h('p', { class: 'small' }, $t('Nog geen code? Vraag ze aan het bestuur.')))
		}
		box.replaceChildren(h('div', { class: 'door' }, h('img', { src: set.logo, alt: set.club }), h('h1', {}, $t('Welkom bij je club')), h('section', { class: 'card' }, h('h2', {}, set.coaches ? $t('Lid, ouder of trainer') : $t('Lid of ouder')), form),
			set.account && btn($t('Openen met mijn Nextcloud-account'), async () => { await enterAs(); role = me ? 'me' : 'trainer'; page = 'start'; if (!me) await coach.load(); draw() }, { class: 'main wide' }),
			h('a', { class: 'button wide staff', href: set.board }, set.staff ? $t('Naar het beheer van de club') : $t('Bestuurslid? Via Nextcloud')),
			$langs(h),
			me || role === 'trainer' ? btn($t('Terug'), async () => draw(), { class: 'wide' }) : null))
	}

	// --- pieces ---
	const card = (title, ...kids) => h('section', { class: 'card' }, title && h('h2', {}, title), kids)
	/** open: what happens when the text is touched. */
	const row = (left, title, under, right, open) => { const text = [h('strong', {}, title), [under].flat().filter(Boolean).map((t) => h('span', {}, t))]; return h('li', { class: 'row' }, left, open ? h('button', { type: 'button', class: 'text open', onclick: open }, text) : h('div', { class: 'text' }, text), right) }
	const date = (d) => h('span', { class: 'date', 'aria-hidden': 'true' }, h('b', {}, day(d, { day: 'numeric' })), day(d, { month: 'short' }).replace('.', ''))
	const hours = (a, b) => a ? (b ? $t`${a} tot ${b}` : a) : null
	const whenOf = (a) => [big(day(a.day)), a.until && a.until !== a.day && $t`tot ${day(a.until, { day: 'numeric', month: 'long' })}`, hours(a.start, a.end)].filter(Boolean).join(', ')
	const several = () => me.people.length > 1

	const pay = (p, f) => {
		const line = (label, text) => h('div', { class: 'row' }, h('div', { class: 'text' }, h('span', {}, label), h('strong', {}, text)), copy(text))
		sheet(`${f.name} ${f.season}${several() ? $t` van ${p.first}` : ''}`, [h('p', {}, me.pay ? $t('Schrijf het bedrag over met deze gegevens. Neem de mededeling precies over, dan herkent de club je betaling.') : $t('Vraag het rekeningnummer aan het bestuur. Zet deze mededeling bij je betaling.')),
			line($t('Bedrag'), euro(f.left)), me.pay && line($t('Rekeningnummer'), me.pay.iban), f.reference && line($t('Mededeling'), f.reference),
			h('p', { class: 'small' }, $t('Heb je al betaald? Dan verdwijnt dit zodra de club haar rekening bijwerkt.'))])
	}
	const signUp = (a, s) => {
		const mine = s.mine.find((x) => x.player === (s.for || s.mine[0].player))
		const count = h('select', {}, Array.from({ length: s.most }, (_, n) => h('option', { value: n + 1 }, String(n + 1))))
		count.value = String(mine.people || 1)
		const answer = h('input', { type: 'text', maxlength: 300, value: mine.answer || '' })
		const put = async (people, text) => update(await api('POST', 'activity', { activity: a.id, player: mine.player, people, answer: answer.value }), text)
		if (s.most === 1 && !s.question && !mine.people) return put(1, $t`${mine.first} is ingeschreven.`)
		sheet(`${a.title}: ${mine.first}`, [s.most > 1 && h('label', {}, $t('Met hoeveel personen?'), count), s.question && h('label', {}, s.question, answer)], (close) => [
			btn(mine.people ? $t('Bewaren') : $t('Inschrijven'), async () => { await put(Number(count.value), mine.people ? $t('Bewaard.') : $t`${mine.first} is ingeschreven.`); close() }, { class: 'main wide' }),
			mine.people > 0 && btn($t('Toch niet komen'), async () => { await put(0, $t`${mine.first} is uitgeschreven.`); close() }, { class: 'wide' })])
	}
	const places = (s) => [s.left !== null && s.open && (s.left === 0 ? $t('Volzet') : s.left === 1 ? $t('Nog 1 plaats') : $t`Nog ${s.left} plaatsen`), s.until && s.open && $t`Inschrijven tot en met ${day(s.until, { day: 'numeric', month: 'long' })}`, !s.open && $t('Inschrijven is afgesloten')].filter(Boolean).join('. ')
	const signButtons = (a) => a.signup && h('div', { class: 'row' }, a.signup.mine.map((x) => {
		const text = several() ? `${x.first}: ` : ''
		const now = x.people > 0 ? (x.people > 1 ? $t`komt met ${x.people}` : $t('komt')) : null
		if (!a.signup.open || (!x.people && a.signup.left === 0)) return x.people > 0 && h('span', { class: 'tag' }, big(text + now))
		return btn(x.people ? big(text + now) + $t(', wijzigen') : text + (several() ? $t('inschrijven') : $t('Inschrijven')), async () => signUp(a, { ...a.signup, for: x.player }), x.people ? {} : { class: 'main' })
	}))
	const helpers = (e) => {
		const list = h('ul', { style: 'list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:14px' })
		const fill = () => {
			const now = me.help.find((x) => x.id === e.id)
			if (!now) return
			list.replaceChildren(...now.rows.map((r) => row(null, r.task, [`${big(day(r.day, { weekday: 'short', day: 'numeric', month: 'short' }))}, ${hours(r.start, r.end)}`, r.left ? (r.left === 1 ? $t('Nog 1 helper nodig') : $t`Nog ${r.left} helpers nodig`) : $t('Genoeg helpers')],
				me.canHelp && h('div', { class: 'pick' }, me.people.map((p) => {
					const on = r.mine.includes(p.id)
					if (!on && !r.open) return null
					return btn((several() ? p.first : $t('Ik help')) + (on ? ' ✓' : ''), async () => { update(await api('POST', 'help', { need: r.id, player: p.id, on: !on }), on ? $t('Uitgeschreven als helper.') : $t('Bedankt om te helpen!')); fill() }, { 'aria-pressed': String(on) })
				})))))
		}
		fill()
		sheet(e.title, [h('p', {}, big(day(e.day))), e.details && h('p', { class: 'details' }, e.details), more.call(e), e.rows.length ? list : h('p', {}, $t('De taken staan er nog niet op.')), !me.canHelp && h('p', { class: 'small' }, me.calls[e.id] ? $t('Het bestuur kiest met jou een taak.') : $t('Inschrijven als helper doe je nu nog in de Tafeltennis App.'))])
	}

	const more = window.ttcMineMore({ h, api, set, say, btn, sheet, copy, card, row, date, day, full, big, today, euro, update, several, me: () => me })

	const coach = window.ttcMineTrainer({ set, today, changed: () => { coach.fresh(); if (role === 'trainer' && !document.querySelector('dialog')) draw(); if (!me && set.open) api('GET', 'me', undefined, true).then((x) => { me = x; if (!document.querySelector('dialog')) draw() }).catch(() => {}) }, h, api, btn, say, sheet, card, row, date, day, big, full, draw: () => draw(), extra: () => [install(), card($t('Dit toestel'), h('p', {}, $t('Je bent hier aangemeld als trainer. Vergrendel je gsm, want je ziet namen van spelers.')), h('div', { class: 'row' }, board(), !me && btn($t('Ook lid of ouder?'), async () => another()),
		set.trainer && btn($t('Afmelden als trainer'), async () => { await coach.empty(); await api('POST', 'trainer/out'); await coach.clear(); stay(true); set.trainer = ''; role = 'me'; me ? draw() : door() }))), card($t('Taal'), $langs(h))] })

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
			sheet(a.title, [h('p', {}, a.under), a.away && h('p', { class: 'small' }, $t('Je gaf door dat je die dag afwezig bent. Een antwoord hier gaat voor.')), note && h('label', {}, a.ask, note)], (close) =>
				h('div', { class: 'say-list' }, Object.entries(a.words).map(([v, t]) => btn([h('i', { class: v }, SIGN[v][1]), t], async () => { await a.put(v, v === 'yes' ? '' : note?.value.trim() || ''); close() }, { class: 'wide', 'aria-pressed': String(a.now === v), 'aria-label': `${a.who}: ${t}` }))))
		}
		if (a.now) return h('button', { type: 'button', class: `tag given ${SIGN[a.now][0]}`, 'aria-label': $t`${a.who}: ${a.away ? $t('Afwezig') : a.words[a.now]}, wijzigen`, onclick: open }, a.away ? $t('Afwezig') : `${SIGN[a.now][1]} ${a.tag?.[a.now] || a.words[a.now]}`)
		return h('div', { class: 'quick' }, btn('✓', async () => a.put('yes', ''), { class: 'yes', 'aria-label': `${a.who}: ${a.words.yes}` }), h('button', { type: 'button', class: 'no', 'aria-label': `${a.who}: ${a.words.no}${a.words.maybe ? $t(' of misschien') : ''}`, onclick: open }, '✕'))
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
		const title = t.free ? t.group : $t`Training ${t.group}`, under = [hours(t.start, t.end), t.location].filter(Boolean).join(', '), info = [t.trainer && $t`Trainer: ${t.trainer}`, t.note, t.plan].filter(Boolean)
		const r = row(date(t.day), title, [under], null, info.length > 0 && (() => sheet(title, [h('p', {}, `${big(day(t.day))}, ${under}`), ...info.map((x) => h('p', { class: 'details' }, x))])))
		if (t.cancelled) { r.append(h('span', { class: 'tag off' }, $t('Gaat niet door'))); return r }
		if (t.free) { // whoever wants to play takes a place
			const left = t.places === null ? null : Math.max(0, t.places - t.coming)
			r.querySelector('.text').append(h('span', {}, [t.coming === 1 ? $t('1 speler komt') : $t`${t.coming} spelers komen`, left !== null && (left ? $t`nog ${left} ${left === 1 ? $t('plaats') : $t('plaatsen')}` : $t('volzet'))].filter(Boolean).join(', ')))
			const put = (x, coming) => async () => update(await api('POST', 'training', { training: t.id, player: x.player, coming, reason: '' }), coming ? $t('Ingeschreven.') : $t('Uitgeschreven.'))
			const list = t.mine.map((x) => x.reply === 'yes' ? btn(`${several() ? `${x.first} ` : ''}✓`, put(x, false), { class: 'given-in', 'aria-label': $t`${x.first} is ingeschreven, uitschrijven` }) : left !== 0 && btn(several() ? x.first : $t('Inschrijven'), put(x, true), { 'aria-label': $t`${x.first} inschrijven` })).filter(Boolean)
			list.length && r.append(h('div', { class: 'row' + (several() ? ' under' : '') }, list))
			return r
		}
		return answers(r, t.mine.map((x) => ({ who: x.first, title, under: `${big(day(t.day))}, ${under}`, now: x.reply, away: x.away, note: x.reason, ask: $t('Bericht voor de trainer (mag leeg blijven)'), words: several() ? { yes: $t('Komt'), no: $t('Komt niet') } : { yes: $t('Ik kom'), no: $t('Ik kom niet') },
			put: async (v, reason) => update(await api('POST', 'training', { training: t.id, player: x.player, coming: v === 'yes', reason }), $t('Doorgegeven.')) })))
	}
	const first = (id) => me.people.find((p) => p.id === id)?.first || ''
	/** Whether someone can play; and once the line-up is known, whether that is right. */
	/** Of another team only on the page of that team, unless they said they can play. */
	const about = (x) => x.picked || x.team || x.reply === 'yes' || x.reply === 'maybe'
	const matchAnswers = (m, all) => m.day < today() || m.score ? [] : m.mine.filter((x) => all || about(x)).map((x) => {
		const base = { who: first(x.player), title: `${m.home_team} – ${m.away_team}`, under: [big(day(m.day)), m.time].filter(Boolean).join(', '), note: x.note }
		return x.picked ? { ...base, hint: $t('is opgesteld'), now: x.answer, tag: { yes: several() ? $t('Speelt') : $t('Je speelt'), no: $t('Kan toch niet') }, words: { yes: $t('Oké, ik speel'), no: $t('Kan toch niet') }, ask: $t('Bericht (mag leeg blijven)'),
			put: async (v, note) => update(await api('POST', 'confirm', { match: m.id, player: x.player, ok: v === 'yes', note }), v === 'yes' ? $t('Bevestigd.') : $t('Doorgegeven aan wie de ploeg opstelt.')) }
			: { ...base, now: x.reply, away: x.away, words: several() ? { yes: $t('Kan spelen'), maybe: $t('Misschien'), no: $t('Kan niet') } : { yes: $t('Ik kan'), maybe: $t('Misschien'), no: $t('Ik kan niet') }, tag: { no: $t('Kan niet') }, ask: $t('Bericht voor de kapitein (mag leeg blijven)'),
				put: async (v, note) => update(await api('POST', 'available', { match: m.id, player: x.player, reply: v, note }), $t('Doorgegeven.')) }
	})
	const scoreTag = (m) => { if (!m.score) return null; const [a, b] = m.home ? m.score : [m.score[1], m.score[0]]; return h('span', { class: 'tag ' + (a > b ? '' : a < b ? 'off' : 'wait2') }, `${m.score.join('-')}${m.score_note ? ` ${m.score_note}` : ''}${m.going ? $t(' tussenstand') : ''}`) }
	const matchRow = (m, all) => {
		const list = matchAnswers(m, all), told = !several() && list.length === 1 && !list[0].now && (list[0].hint ? $t('Je bent opgesteld. Kun je spelen?') : $t('Kun je spelen?'))
		return answers(row(date(m.day), `${m.home_team} – ${m.away_team}`, [m.time, told], scoreTag(m), () => matchSheet(m).catch((e) => say(e.message, true))), list)
	}
	const matchSheet = async (m) => {
		const got = await api('GET', `match/${m.id}`), l = got.lines
		const names = (side, at) => at.map((n) => side.find((x) => x.at === n)?.name).filter(Boolean).join($t(' en ')) || '–'
		const REPLY = { yes: $t('kan spelen'), maybe: 'misschien', no: $t('kan niet') }
		sheet(`${m.home_team} – ${m.away_team}`, [h('p', {}, [big(day(m.day)), m.time].filter(Boolean).join(', ')), m.score && h('div', {}, scoreTag(m)), m.note && h('p', { class: 'details' }, m.note), m.venue && !m.score && h('div', {}, h('h3', {}, $t('Zaal')), h('p', {}, m.venue)),
			got.who.length > 0 && h('div', {}, h('h3', {}, got.who.some((x) => x.picked) ? $t('Opstelling') : $t('Ploeg')), h('ul', { class: 'plain' }, (got.who.some((x) => x.picked) ? got.who.filter((x) => x.picked) : got.who).map((x) => h('li', {}, [x.name, x.ranking, x.picked ? { yes: 'bevestigd', no: $t('kan toch niet') }[x.answer] : REPLY[x.reply]].filter(Boolean).join(', '))))),
			more.rides(m, got),
			l && h('div', {}, h('h3', {}, $t('Partijen')), h('ul', { class: 'games' }, l.games.map((g) => h('li', {}, h('div', {}, h('span', { class: g.hs > g.as ? 'win' : null }, names(l.home, g.h)), h('span', { class: g.as > g.hs ? 'win' : null }, names(l.away, g.a))), h('div', { class: 'sets' }, h('b', {}, `${g.hs}-${g.as}`), h('span', {}, g.sets.flatMap((x) => [h('i', {}, x), ' '])))))))])
	}

	// --- live ---
	const live = async () => {
		const box = h('div', { class: 'live' })
		let last = null
		const score = window.ttcScore(h, async (body) => { last = await api('POST', 'live', body); return last })
		const play = (m, g) => { const d = h('dialog', { 'aria-label': $t('Tellen') }, h('div', {}, h('h2', {}, $t`Partij ${g.number}`), score.counter(m.id, g), h('button', { type: 'button', class: 'wide', onclick: () => d.close() }, $t('Sluiten')))); d.addEventListener('close', () => { d.remove(); refresh().catch(() => {}) }); document.body.append(d); d.showModal() }
		const add = (m) => {
			const ours = h('input', { list: 'ours', maxlength: 120 }), theirs = h('input', { maxlength: 120 }), number = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 30, value: String(Math.max(0, ...m.games.map((g) => g.number)) + 1) })
			sheet($t('Partij starten'), [h('label', {}, $t('Partij'), number), h('label', {}, $t('Onze speler'), ours), h('label', {}, $t('Tegenstander'), theirs), h('datalist', { id: 'ours' }, m.players.map((x) => h('option', { value: x })))], (close) => btn($t('Beginnen met tellen'), async () => {
				if (!ours.value.trim()) throw new Error($t('Vul onze speler in.'))
				if (m.games.some((g) => g.number === Number(number.value))) throw new Error($t('Deze partij bestaat al.'))
				close(); play(m, { number: Number(number.value), ours: ours.value.trim(), theirs: theirs.value.trim(), best: 5, points: '', isNew: true })
			}, { class: 'main wide' }))
		}
		const fill = ({ matches }) => box.replaceChildren(...(matches.length ? matches.map((m) => h('section', {}, h('h3', {}, `${m.home_team} – ${m.away_team}`), h('p', { class: 'sc-score' }, score.total(m).join(' – ')), h('p', { class: 'small' }, score.source(m)),
			m.games.length > 0 && h('ul', { class: 'sc-list' }, m.games.map((g) => score.line(g, m.may && ((x) => btn($t('Tellen'), async () => play(m, x)))))), m.may && btn($t('Partij starten'), async () => add(m)))) : [h('p', {}, $t('Er zijn vandaag geen wedstrijden.'))]))
		const refresh = async () => fill(await api('GET', 'live'))
		await refresh()
		sheet($t('Live vandaag'), box)
		const t = setInterval(() => { if (!box.isConnected) return clearInterval(t); if (!document.hidden && document.querySelectorAll('dialog').length === 1) refresh().catch(() => {}) }, 12000)
	}
	const myMatches = () => (me.competition?.teams || []).flatMap((t) => t.matches).filter((m) => m.mine.some(about) && m.day >= today() && !m.score).filter((m, n, l) => l.findIndex((x) => x.id === m.id) === n)
	/** The next match of every team for which they did not sign up yet. */
	const openMatches = () => { const own = new Set(myMatches().map((m) => m.id)); return (me.competition?.teams || []).map((t) => t.matches.find((m) => m.day >= today() && !m.score)).filter((m, n, l) => m?.mine.length && !own.has(m.id) && l.findIndex((x) => x?.id === m.id) === n).sort((a, b) => a.day.localeCompare(b.day) || String(a.time || '').localeCompare(String(b.time || ''))) }
	const playsToday = () => (me.competition?.teams || []).some((t) => t.matches.some((m) => m.day === today()))
	const liveCard = () => playsToday() && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, $t('Wedstrijden vandaag')), h('span', {}, $t('Volg de stand of tel mee'))), btn($t('Live'), live, { class: 'main', 'aria-label': $t('Live bekijken') })))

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
	const TRAIN = { no: $t('niet trainen'), adapted: $t('aangepast trainen'), full: $t('alles mag weer') }
	const openFigures = (p, text, wide) => btn(text, async () => { const d = await api('GET', `figures/${p.id}`); sheet($t`Cijfers van ${p.first}`, figures.view(d, card, (title, body) => sheet(title, body))) }, { class: wide || null, 'aria-label': $t`Partijen, statistieken en duels van ${p.first}` })
	const figureCard = (p, named) => {
		const f = me.follow?.[p.id], now = f?.points[f.points.length - 1]
		if (!f || (!now && !f.figures)) return null
		return card((f.figures ? $t('Cijfers') : $t('Punten')) + (named ? $t` van ${p.first}` : ''), now && h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', { class: 'big' }, String(now.points)), h('span', {}, $t`punten bij de federatie, op ${full(now.date)}`))), now && line(f.points),
			f.figures && openFigures(p, $t('Partijen, statistieken en duels'), 'wide'))
	}
	/** The figures are only here, on the first page. */
	const shortFigures = () => {
		const all = me.people.filter((p) => me.follow?.[p.id]), now = (p) => me.follow[p.id].points.at(-1), seen = all.filter((p) => me.follow[p.id].short || me.follow[p.id].figures || now(p))
		if (!seen.length) return all.length && me.competition?.teams.length ? card($t('Cijfers'), h('p', {}, $t`Er staat nog geen federatienummer op ${several() ? $t('de ledenfiches') : $t('je ledenfiche')}. Vraag het bestuur om dat in te vullen, dan verschijnen hier de partijen en statistieken.`)) : null
		if (seen.length > 1) return card($t('Cijfers'), h('ul', { class: 'lines' }, seen.map((p) => { const s = me.follow[p.id].short; return row(null, p.first, [[s?.ranking, now(p) && $t`${now(p).points} punten`].filter(Boolean).join(', '), s ? $t`${s.won} van ${s.played} gewonnen${s.now ? $t(' dit seizoen') : $t` in ${s.season}`}` : $t('Nog geen partijen')], me.follow[p.id].figures ? openFigures(p, $t('Bekijken')) : null) })))
		if (!me.follow[seen[0].id].short) return figureCard(seen[0], several())
		const p = seen[0], s = me.follow[p.id].short, tile = (text, big1, under) => h('div', {}, h('span', {}, text), h('strong', {}, big1), under && h('span', {}, under))
		return card(null, h('div', { class: 'row head' }, h('h2', { class: 'text' }, $t('Cijfers') + (several() ? $t` van ${p.first}` : '')), openFigures(p, $t('Alle cijfers'), 'soft')),
			h('div', { class: 'short' }, s.ranking && tile($t('Klassement'), s.ranking), now(p) && tile($t('Punten'), String(now(p).points)), tile($t('Gewonnen'), `${Math.round(100 * s.won / s.played)}%`, $t`${s.won} van ${s.played}${s.now ? '' : `, ${s.season}`}`)),
			h('div', { class: 'form' }, h('span', {}, s.last.length > 1 ? $t`Laatste ${s.last.length}` : $t('Laatste')), s.last.map((g) => h('span', { class: 'tag' + (g.won ? '' : ' off'), title: `${day(g.day)}, ${g.name || $t('onbekend')}` }, h('span', { class: 'fi-hide' }, $t`${g.won ? $t('Gewonnen') : $t('Verloren')} tegen ${g.name || $t('onbekend')} `), g.sets ? g.sets.join('-') : g.won ? 'W' : 'V'))))
	}
	const ASPECTS = [['technique', $t('Techniek')], ['physical', $t('Fysiek')], ['mental', $t('Mentaal')], ['behaviour', $t('Gedrag')]]
	/** How the player sees it; the trainer reads it. */
	const selfCard = (p, last) => {
		const open = () => {
			const chosen = Object.fromEntries(ASPECTS.map(([n]) => [n, null])), note = h('textarea', { rows: 3, maxlength: 1000 })
			const scale = ([n, text]) => { const b = [1, 2, 3, 4, 5].map((v) => h('button', { type: 'button', 'aria-pressed': 'false', 'aria-label': $t`${text}: ${v} op 5`, onclick: () => { chosen[n] = chosen[n] === v ? null : v; b.forEach((x, i) => x.setAttribute('aria-pressed', String(chosen[n] === i + 1))) } }, String(v))); return h('div', {}, h('h3', {}, text), h('div', { class: 'scale' }, b)) }
			sheet($t`Hoe ${several() ? $t`ziet ${p.first}` : $t('zie jij')} het?`, [h('p', {}, $t('1 is nog moeilijk, 5 gaat heel goed. Je trainers lezen dit.')), ASPECTS.map(scale), h('label', {}, $t('Waar wil je aan werken?'), note)], (close) => btn($t('Bewaren'), async () => { update(await api('POST', 'self', { player: p.id, values: { ...chosen, note: note.value } }), $t('Doorgegeven aan de trainers.')); close() }, { class: 'main wide' }))
		}
		return card(several() ? $t`Hoe ziet ${p.first} het zelf?` : $t('Hoe zie jij het?'), last.day ? [h('p', { class: 'small' }, $t`Ingevuld op ${full(last.day)}`), h('dl', { class: 'marks' }, ASPECTS.filter(([n]) => last[n]).map(([n, t]) => h('div', {}, h('dt', {}, t), h('dd', { 'aria-label': $t`${last[n]} op 5` }, '●'.repeat(last[n]) + '○'.repeat(5 - last[n]))))), last.note && h('p', { class: 'details' }, last.note)] : h('p', {}, $t('Geef jezelf een cijfer en zeg waar je aan wilt werken. Je trainers lezen het.')), btn(last.day ? $t('Opnieuw invullen') : $t('Invullen'), async () => open()))
	}
	// What to work on, with exercises. Asked only when this page is open, once per member.
	const advice = {}, rates = window.ttcRate({ h, say: (...x) => say(...x), drawing: (n) => `${document.body.dataset.base}/api/club/drawing/${encodeURIComponent(n)}?v=1` })
	const adviceCard = (p) => {
		const box = h('div', {}, h('p', {}, $t('Laden…')))
		advice[p.id] ||= api('GET', 'club/advice/' + p.id)
		advice[p.id].then((a) => box.replaceChildren(rates.mine(a) || h('p', {}, $t('Hier komt wat al goed gaat, waar je aan kunt werken en welke oefeningen daarbij helpen. Je trainers hebben nog te weinig ingevuld.')))).catch((e) => { delete advice[p.id]; box.replaceChildren(h('p', {}, e.message)) })
		return card(several() ? $t`Waar ${p.first} aan kan werken` : $t('Waar je aan kunt werken'), box)
	}
	const followCards = (p, look = false) => {
		const f = me.follow?.[p.id]
		if (!f) return []
		return [
			f.injuries.length > 0 && card($t('Blessure'), h('ul', {}, f.injuries.map((i) => row(null, i.what, [$t`Sinds ${full(i.start_date)}, ${TRAIN[i.training]}`, i.expected_return && $t`Verwacht terug op ${full(i.expected_return)}`]))), h('p', { class: 'small' }, $t('Klopt dit niet meer, of wil je niet dat de club dit bijhoudt? Zeg het aan je trainer.'))),
			f.goals.length > 0 && card($t('Doelen'), h('ul', {}, f.goals.map((g) => row(null, g.title, [g.note, g.target_date && $t`Tegen ${full(g.target_date)}`], g.status === 'achieved' ? h('span', { class: 'tag' }, $t('Gehaald')) : null)))),
			f.advice && (look ? adviceCard(p) : true),
			f.tests?.length > 0 && card($t('Fysieke testen'), h('ul', {}, f.tests.map((t) => { const a = t.list.at(-1), b = t.list.at(-2), n = (v) => Number(v.value.replace(',', '.')), unit = t.unit ? ` ${t.unit}` : ''; return row(null, t.name, [$t`${a.value}${unit} op ${full(a.day)}`, b && $t`Vorige keer ${b.value}${unit}`], b && n(a) !== n(b) && (n(a) > n(b)) !== t.lower ? h('span', { class: 'tag' }, $t('Beter')) : null) }))),
			f.self && selfCard(p, f.self),
			...f.assessments.slice(0, 3).map((a) => card($t`Van je trainer, ${full(a.day)}`, h('dl', { class: 'marks' }, ASPECTS.filter(([n]) => a[n]).map(([n, t]) => h('div', {}, h('dt', {}, t), h('dd', { 'aria-label': $t`${a[n]} op 5` }, '●'.repeat(a[n]) + '○'.repeat(5 - a[n]))))),
				a.strengths && h('div', {}, h('h3', {}, $t('Wat gaat goed?')), h('p', { class: 'details' }, a.strengths)), a.next && h('div', {}, h('h3', {}, $t('Waar werken we aan?')), h('p', { class: 'details' }, a.next)), a.author && h('p', { class: 'small' }, a.author)))].filter(Boolean)
	}

	// --- chat ---
	const talk = window.ttcTalk({ h, api, say, options: (title, acts) => { const close = sheet(title, acts.map(([text, f]) => btn(text, async () => { await f(); close() }, { class: 'wide' }))) }, form: (title, body, text, f) => sheet(title, body, (close) => btn(text, async () => { await f(); close() }, { class: 'main wide' })) })
	const count = (n) => { if (me && me.chat !== null && me.chat !== n) { me.chat = n; const b = document.querySelector('nav .new'); if (b) { b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n } } }
	const openRoom = (id) => { page = 'chat'; room = id; draw(); scrollTo(0, 0) }
	const chats = () => {
		const list = h('div', {}, h('p', {}, $t('Laden…')))
		const fill = async () => {
			const got = (await api('GET', 'chat')).chats
			count(got.reduce((t, c) => t + c.unread, 0))
			list.replaceChildren(got.length ? talk.list(got, openRoom) : h('p', {}, $t('Je zit nog in geen groep of ploeg.')))
		}
		fill().catch((e) => { if (!e.out) list.replaceChildren(h('p', {}, e.message)) })
		const t = setInterval(() => { if (!list.isConnected) return clearInterval(t); if (!document.hidden) fill().catch(() => {}) }, 15000)
		return [card(null, list), btn($t('Nieuw gesprek'), async () => { const got = await api('GET', 'chat/start'); const close = sheet($t('Nieuw gesprek'), talk.people(got.with, (id) => { close(); openRoom(id) })) })]
	}
	const roomView = () => {
		const title = h('h1', {}, ' '), sub = h('p', {}, ''), more = h('button', { type: 'button', class: 'info', 'aria-label': $t('Over dit gesprek') }, $t('Info'))
		const name = (m) => m.kind === 't' ? $tx(m.title) : m.title
		const box = talk.view(room, (m, again) => {
			title.textContent = name(m)
			sub.textContent = $tx(m.sub) || ''
			more.onclick = () => {
				const set = async (v, text) => { await api('POST', 'chat/set', { chat: room, ...v }); await again(); say(text); close() }
				const close = sheet(name(m), [h('p', {}, $tx(m.readers)), h('p', { class: 'small' }, $t('Tik op een bericht om het te melden aan het bestuur. Berichten verdwijnen na een jaar.')),
					btn(m.muted ? $t('Meldingen weer aan') : $t('Geen meldingen van dit gesprek'), async () => set({ muted: !m.muted }, $t('Bewaard.')), { class: 'wide' }),
					m.kind === 'm' && m.stopped !== 'other' && btn(m.stopped ? $t('Gesprek weer openen') : $t('Gesprek stoppen'), async () => set({ stopped: !m.stopped }, m.stopped ? $t('Het gesprek is weer open.') : $t('Gestopt. Niemand kan hier nog schrijven.')), { class: 'wide' })])
			}
		})
		return [h('header', { class: 'top room' }, h('button', { type: 'button', class: 'back', 'aria-label': $t('Terug naar de gesprekken'), onclick: () => { room = null; load().catch(() => {}); draw() } }, '‹'), h('div', {}, title, sub), more), box]
	}

	// --- messages on this phone ---
	const SUPPORT = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
	const worker = () => navigator.serviceWorker.register(set.base + '/sw.js', { scope: set.base })
	const same = (a, key) => a && btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === key
	const pushOn = async () => {
		if (await Notification.requestPermission() !== 'granted') throw new Error($t('Je toestel laat geen meldingen toe. Zet ze aan bij de instellingen van je toestel, bij deze app of website.'))
		const reg = await worker()
		await new Promise((ok) => { const w = reg.active ? null : reg.installing || reg.waiting; if (!w) return ok(); w.addEventListener('statechange', () => { if (w.state === 'activated') ok() }) })
		let s = await reg.pushManager.getSubscription()
		if (s && !same(s.options.applicationServerKey, me.push.key)) { await s.unsubscribe(); s = null }
		s = s || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: me.push.key })
		const j = s.toJSON()
		update(await api('POST', 'push', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }), $t('Meldingen staan aan op dit toestel.'))
	}
	const pushOff = async () => {
		const s = SUPPORT && await (await navigator.serviceWorker.getRegistration(set.base))?.pushManager.getSubscription()
		await s?.unsubscribe()
		update(await api('POST', 'push/off'), $t('Meldingen staan uit op dit toestel.'))
	}
	const ABOUT = $t('Je krijgt een bericht bij een afgelaste training, als je opgesteld staat, als de club helpers zoekt en bij nieuwe chatberichten.')
	const pushCard = () => {
		const ios = /iPhone|iPad/.test(navigator.userAgent)
		if (!SUPPORT) return card($t('Meldingen'), h('p', {}, ios ? $t('Zet je club eerst op je beginscherm: tik in Safari op Delen en kies “Zet op beginscherm”. Open ze dan daar en zet hier de meldingen aan. Je iPhone moet iOS 16.4 of nieuwer hebben.') : $t('Deze browser kan geen meldingen tonen.')))
		return card($t('Meldingen'), h('p', {}, me.push.on ? $t('Staan aan op dit toestel. ') + ABOUT : ABOUT), me.push.on ? btn($t('Meldingen uitzetten'), pushOff) : btn($t('Meldingen aanzetten'), pushOn, { class: 'main' }))
	}
	const pushHint = () => SUPPORT && !me.push.on && Notification.permission === 'default' && !localStorage.getItem('ttc-mijn-push') && card($t('Meldingen op dit toestel'), h('p', {}, ABOUT), h('div', { class: 'row' }, btn($t('Aanzetten'), pushOn, { class: 'main' }), btn($t('Nu niet'), async () => { localStorage.setItem('ttc-mijn-push', '1'); draw() })))
	// The phone can change its address by itself; tell the club the new one.
	const pushSame = async () => {
		if (!SUPPORT || !me.push.on || Notification.permission !== 'granted') return
		const s = await (await worker()).pushManager.getSubscription(), j = s?.toJSON()
		if (j && localStorage.getItem('ttc-mijn-at') !== $lang + j.endpoint) { await api('POST', 'push', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }); localStorage.setItem('ttc-mijn-at', $lang + j.endpoint) }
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
			for (const f of p.fees.filter((x) => x.open && x.left > 0)) out.push(row(null, $t`Lidgeld ${several() ? $t`van ${p.first}` : f.season}`, `${f.name}, ${euro(f.left)}${f.due ? $t`, tegen ${full(f.due)}` : ''}`, btn($t('Betalen'), async () => pay(p, f), { class: 'main' })))
			const photo = p.decides && p.consents.find((c) => c.name === 'consent_photo' && !c.value)
			if (photo) out.push(row(null, several() ? $t`Mogen foto’s van ${p.first} op de website?` : $t('Mogen er foto’s van jou op de website?'), $t('Je kunt dit altijd wijzigen.'), yesNo(p, photo)))
		}
		return out
	}
	const yesNo = (p, c) => h('div', { class: 'pick' }, [['yes', $t('Ja')], ['no', $t('Nee')]].map(([v, t]) => btn(t, async () => update(await api('POST', 'consent', { player: p.id, name: c.name, value: v }), $t('Bewaard.')), { 'aria-pressed': String(c.value === v), 'aria-label': `${$tx(c.text)}, ${p.first}: ${t}` })))
	const agendaRow = (a) => {
		const under = [hours(a.start, a.end), a.location].filter(Boolean).join(', '), week = a.weeks && (a.weeks === 1 ? $t('Elke week') : $t`Om de ${a.weeks} weken`), long = a.until && a.until !== a.day && $t`Tot ${day(a.until, { day: 'numeric', month: 'long' })}`, left = a.signup && places(a.signup)
		const r = row(date(a.day), a.title, [long, under, week, left], null, a.rows ? () => helpers(a) : (a.details || a.signup) && (() => sheet(a.title, [h('p', {}, [whenOf(a), a.location].filter(Boolean).join(', ')), a.details && h('p', { class: 'details' }, a.details), left && h('p', { class: 'small' }, left)])))
		if (a.rows) r.append(btn(me.canHelp ? $t('Helpen') : $t('Taken'), async () => helpers(a), { 'aria-label': `${a.title}: ${me.canHelp ? $t('helpen') : $t('taken bekijken')}` }))
		else if (a.signup) { const s = signButtons(a); if (s?.childElementCount) { if (several()) s.classList.add('under'); r.append(s) } }
		return r
	}
	/** What is ahead, in blocks of a week and later of a month. */
	const blocks = (all) => {
		const now = today(), at = (n) => new Date(Date.parse(now + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), rest = (7 - new Date(now + 'T00:00:00Z').getUTCDay()) % 7
		const name = (d) => d <= at(rest) ? $t('Deze week') : d <= at(rest + 7) ? $t('Volgende week') : big(day(d, d.slice(0, 4) === now.slice(0, 4) ? { month: 'long' } : { month: 'long', year: 'numeric' }))
		const out = new Map()
		for (const [d, el] of all) { const n = name(d); out.set(n, [...(out.get(n) || []), el]) }
		return [...out].map(([n, list]) => card(n, h('ul', { class: 'lines' }, list.map((f) => f()))))
	}
	/** The agenda in the calendar of the phone: a secret address that the calendar reads by itself. */
	const calendarCard = () => card($t('In je eigen agenda'), h('p', {}, $t('Zet trainingen, wedstrijden en activiteiten in de agenda van je telefoon of computer. Wijzigingen komen vanzelf mee.')), btn($t('In mijn agenda zetten'), async () => {
		const show = ({ url }) => {
			const at = url.replace(/^https?:/, 'webcal:')
			const close = sheet($t('In je eigen agenda'), [h('h3', {}, $t('iPhone, iPad of Mac')), h('a', { class: 'button main wide', href: at }, $t('Openen in Agenda')), h('p', { class: 'small' }, $t('Kies daarna “Abonneer” of “Voeg toe”.')), h('h3', {}, $t('Google Agenda (Android)')), h('p', { class: 'small' }, $t('Open calendar.google.com op een computer. Kies bij “Andere agenda’s” het plusteken en dan “Via URL”. Plak dit adres. Google leest het enkele keren per dag opnieuw.')), h('div', { class: 'row' }, h('span', { class: 'text address' }, url), copy(url)),
				h('p', { class: 'small' }, $t('Dit adres is alleen voor jou. Wie het heeft, ziet jullie agenda. Heb je het per ongeluk gedeeld? Maak dan een nieuw adres. Het oude stopt meteen.'))], () => btn($t('Nieuw adres maken'), async () => { const got = await api('POST', 'calendar'); close(); show(got); say($t('Het oude adres werkt niet meer.')) }, { class: 'wide' }))
		}
		show(await api('GET', 'calendar'))
	}))
	const install = () => {
		if (matchMedia('(display-mode: standalone)').matches || navigator.standalone || localStorage.getItem('ttc-mijn-hint')) return null
		const ios = /iPhone|iPad/.test(navigator.userAgent), android = /Android/.test(navigator.userAgent)
		if (!ios && !android) return null
		return card($t('Zet je club op je beginscherm'), h('p', {}, ios ? $t('Tik onderaan in Safari op Delen en kies “Zet op beginscherm”. Open de app dan daar en meld je nog één keer aan. ') + (set.mails ? $t('Vraag daarvoor een nieuwe code.') : $t('De code van het bestuur werkt op drie toestellen.')) : $t('Open het menu van je browser en kies “Toevoegen aan startscherm”.')),
			btn($t('Begrepen'), async () => { localStorage.setItem('ttc-mijn-hint', '1'); draw() }))
	}
	/** Who plays in the next match of your team, as the trainer made it known. */
	const lineupCard = (t, m) => card($t`Opstelling ploeg ${t.name}`, h('p', { class: 'small' }, `${big(day(m.day))}${m.time ? `, ${m.time}` : ''}: ${m.home_team} – ${m.away_team}`),
		m.who.length ? h('ol', { class: 'team' }, m.who.map((x, n) => h('li', { class: me.people.some((p) => p.id === x.id) ? 'me' : null }, h('b', {}, String(n + 1)), h('span', {}, x.name), x.answer && h('small', { class: x.answer }, x.answer === 'yes' ? $t('Bevestigd') : $t('Kan toch niet'))))) : h('p', {}, $t('De opstelling is nog niet bekend.')),
		m.can && h('ul', { class: 'can' }, [['yes', '✓', $t('Kan spelen')], ['maybe', '?', $t('Misschien')], ['no', '✕', $t('Kan niet')], ['none', '–', $t('Nog geen antwoord')]].filter(([k]) => m.can[k].length).map(([k, sign, text]) => h('li', { class: k }, h('i', { 'aria-hidden': 'true' }, sign), h('span', {}, h('b', {}, `${text} (${m.can[k].length})`), ' ' + m.can[k].join(', '))))))
	/** Which cards stand on the start page, chosen on this phone. */
	let widgets = []
	const shownAt = () => { try { return JSON.parse(localStorage.getItem('ttc-home')) || {} } catch { return {} } }
	/** All cards in the order chosen on this phone. One that is new since then comes after the one it follows from the start. */
	const inOrder = () => {
		const keys = widgets.map((w) => w[0]), order = (shownAt().order || []).filter((k, n, l) => keys.includes(k) && l.indexOf(k) === n)
		keys.forEach((k, n) => { if (!order.includes(k)) order.splice(n ? order.indexOf(keys[n - 1]) + 1 : 0, 0, k) })
		return order.map((k) => widgets.find((w) => w[0] === k))
	}
	const arrange = () => {
		const list = h('ul', { class: 'switches' })
		const keep = (set) => { try { localStorage.setItem('ttc-home', JSON.stringify({ ...shownAt(), ...set })) } catch { say($t('Dat lukte niet. Probeer opnieuw.'), true) } draw() }
		const fill = (focus) => {
			const now = shownAt(), seen = inOrder().filter((w) => w[3])
			const move = (n, by) => {
				const order = inOrder().map((w) => w[0]), k = seen[n][0], to = seen[n + by][0]
				order.splice(order.indexOf(k), 1)
				order.splice(order.indexOf(to) + (by > 0 ? 1 : 0), 0, k)
				keep({ order })
				fill([k, by])
			}
			list.replaceChildren(...seen.map(([k, text, first], n) => {
				const c = k === 'todo' ? h('small', {}, $t('altijd')) : h('input', { type: 'checkbox', role: 'switch', checked: now[k] ?? first })
				if (k !== 'todo') c.addEventListener('change', () => keep({ [k]: c.checked }))
				const arrow = (by, sign, label) => h('button', { type: 'button', class: 'move', disabled: !seen[n + by], 'aria-label': label, 'data-move': k + by, onclick: () => move(n, by) }, sign)
				return h('li', {}, arrow(-1, '↑', $t`${text} naar boven`), arrow(1, '↓', $t`${text} naar onder`), h('label', {}, h('span', {}, text), c))
			}))
			if (focus) [focus[0] + focus[1], focus[0] + -focus[1]].map((x) => list.querySelector(`[data-move="${x}"]`)).find((b) => !b.disabled)?.focus()
		}
		fill()
		sheet($t('Startpagina aanpassen'), [h('p', {}, $t('Kies wat je op je startpagina wilt zien. Met de pijlen zet je het in je eigen volgorde.')), list])
	}
	const PAGES = {
		start: [$t('Start'), () => {
			const jobs = [...todo(), ...club.todo()], help = me.help.filter((e) => e.rows.some((r) => r.left > 0)), calls = me.help.filter((e) => me.calls[e.id] && me.people.some((p) => !me.calls[e.id].mine[p.id]))
			const next = [...me.agenda.map((a) => [a.day, a.start, () => agendaRow(a)]), ...me.trainings.map((t) => [t.day, t.start, () => trainingRow(t)]), ...myMatches().map((m) => [m.day, m.time, () => matchRow(m)])]
				.sort((a, b) => a[0].localeCompare(b[0]) || String(a[1] || '').localeCompare(String(b[1] || ''))).slice(0, 5)
			const few = (list, f) => h('ul', { class: 'lines' }, list.slice(0, 3).map(f)), teams = me.competition?.teams || [], ours = teams.filter((t) => t.mine)
			const done = ours.flatMap((t) => t.matches).filter((m, n, l) => m.score && l.findIndex((x) => x.id === m.id) === n).sort((a, b) => b.day.localeCompare(a.day)), places = ours.map((t) => [t, t.table.find((r) => r.ours)]).filter((x) => x[1])
			/** What can stand on this page: a name to choose it by, whether it stands there from the start, and the card. A card without anything to show is left out. */
			widgets = [
				['live', $t('Live stand'), true, teams.length > 0, () => liveCard()],
				['figures', $t('Cijfers'), true, teams.length > 0, () => shortFigures()],
				['chat', $t('Nieuwe chatberichten'), true, me.chat !== null, () => me.chat > 0 && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, me.chat === 1 ? $t('1 nieuw chatbericht') : $t`${me.chat} nieuwe chatberichten`)), btn($t('Lezen'), async () => { page = 'chat'; room = null; draw() }, { class: 'main' })))],
				['todo', $t('Nog te doen'), true, true, () => [pushHint(), jobs.length > 0 && card($t('Nog te doen'), h('ul', {}, jobs)), ...calls.map((e) => card($t`Helpers gezocht: ${e.title}`, h('p', { class: 'small' }, big(day(e.day))), more.call(e))), ...more.orders()]],
				['lineup', $t('Opstelling van mijn ploeg'), true, teams.length > 0, () => teams.map((t) => [t, t.matches.find((m) => m.who)]).filter((x) => x[1]).map(([t, m]) => lineupCard(t, m))],
				['soon', $t('Binnenkort'), true, true, () => card($t('Binnenkort'), next.length ? h('ul', { class: 'lines' }, next.map((x) => x[2]())) : h('p', {}, $t('Er staat nog niets op de agenda.')))],
				['signup', $t('Aanmelden voor een wedstrijd'), true, teams.length > 0, () => { const open = openMatches(); return open.length > 0 && card($t('Aanmelden voor een wedstrijd'), h('p', { class: 'small' }, $t('Voor welke ploeg kun je spelen? Wie de ploeg opstelt, ziet het meteen.')), few(open, (m) => matchRow(m, true)), open.length > 3 && h('details', {}, h('summary', {}, $t`Nog ${open.length - 3} tonen`), h('ul', { class: 'more lines' }, open.slice(3).map((m) => matchRow(m, true))))) }],
				['trainings', $t('Volgende trainingen'), false, me.trainings.length > 0, () => card($t('Volgende trainingen'), few(me.trainings, trainingRow))],
				['matches', $t('Mijn wedstrijden'), false, teams.length > 0, () => myMatches().length > 0 && card($t('Mijn wedstrijden'), few(myMatches(), (m) => matchRow(m)))],
				['results', $t('Uitslagen van mijn ploeg'), false, ours.length > 0, () => done.length > 0 && card($t('Uitslagen van mijn ploeg'), few(done, (m) => matchRow(m)))],
				['standing', $t('Stand van mijn ploeg'), false, ours.length > 0, () => places.length > 0 && card($t('Stand van mijn ploeg'), h('ul', { class: 'lines' }, places.map(([t, r]) => row(h('span', { class: 'place' }, String(r.pos)), $t`Ploeg ${t.name}`, t.division, h('span', { class: 'tag' }, $t`${r.points} ptn.`)))))],
				['activities', $t('Activiteiten van de club'), false, me.agenda.length > 0, () => card($t('Activiteiten van de club'), few(me.agenda, (a) => agendaRow(a)))],
				['helpers', $t('Helpers gezocht'), true, me.help.length > 0, () => help.length > 0 && card($t('Helpers gezocht'), h('ul', {}, help.map((e) => row(date(e.day), e.title, $t`Nog ${e.rows.reduce((t, r) => t + r.left, 0)} plaatsen vrij`, btn($t('Bekijken'), async () => helpers(e))))))],
				['fee', $t('Lidgeld'), true, me.people.some((p) => p.fees.length), () => !jobs.length && me.people.some((p) => p.fees.length) && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, $t('Lidgeld'))), h('span', { class: 'tag' }, $t('Betaald'))))],
			]
			const chosen = shownAt()
			return [...inOrder().flatMap(([k, , first, there, make]) => there && (k === 'todo' || (chosen[k] ?? first)) ? make() : []), h('p', { class: 'arrange' }, btn($t('Startpagina aanpassen'), async () => arrange())), install()]
		}, () => me.hello ? $t`Dag ${me.hello}` : $t('Welkom')],
		agenda: [$t('Agenda'), () => {
			const all = [...[...me.agenda, ...me.help].map((a) => [a.day, a.start, () => agendaRow(a)]), ...me.trainings.map((t) => [t.day, t.start, () => trainingRow(t)]), ...myMatches().map((m) => [m.day, m.time, () => matchRow(m)])]
				.sort((a, b) => a[0].localeCompare(b[0]) || String(a[1] || '').localeCompare(String(b[1] || ''))).map((x) => [x[0], x[2]])
			return [more.away(), ...(all.length ? blocks(all) : [card(null, h('p', {}, $t('Er staat nog niets op de agenda.')))]), calendarCard()]
		}, () => $t('Agenda')],
		sport: [$t('Competitie'), () => {
			const teams = me.competition.teams, t = teams.find((x) => x.id === team) || teams[0]
			const next = t.matches.filter((m) => !m.score && m.day >= today()), done = t.matches.filter((m) => m.score).reverse()
			const more = (list, f) => [h('ul', { class: 'lines' }, list.slice(0, 5).map(f)), list.length > 5 && h('details', {}, h('summary', {}, $t`Alle ${list.length} tonen`), h('ul', { class: 'more lines' }, list.slice(5).map(f)))]
			return [liveCard(),
				teams.length > 1 && h('label', {}, $t('Ploeg'), (() => { const s = h('select', { onchange: (e) => { team = e.target.value; draw() } }, teams.map((x) => h('option', { value: x.id }, $t`Ploeg ${x.name}${x.mine ? $t(' (jouw ploeg)') : ''}, ${x.division}`))); s.value = t.id; return s })()),
				!t.mine && next.some((m) => m.mine.length) && h('p', { class: 'small' }, $t('Je kunt je voor deze ploeg aanmelden. Wie de ploeg opstelt, ziet het meteen.')),
				card($t('Volgende wedstrijden'), next.length ? more(next, (m) => matchRow(m, true)) : h('p', {}, $t('Er zijn geen wedstrijden meer gepland.'))),
				done.length > 0 && card($t('Uitslagen'), more(done, (m) => matchRow(m))),
				t.table.length > 0 && card($t('Stand'), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, $t('Ploeg')), h('th', {}, $t('Gesp.')), h('th', {}, $t('Ptn.')))), h('tbody', {}, t.table.map((r) => h('tr', { class: r.ours ? 'ours' : null }, h('td', {}, String(r.pos)), h('td', {}, r.team), h('td', {}, String(r.played)), h('td', {}, String(r.points))))))),
				h('p', { class: 'small' }, $t('Kalender, uitslagen en stand komen van de tafeltennisfederatie (VTTL).'))]
		}, () => $t('Competitie')],
		chat: [$t('Chat'), chats, () => $t('Chat')],
		more: [$t('Meer'), () => {
			const line = (k, text, right, to) => h('li', {}, h('button', { type: 'button', class: 'go', onclick: to }, icon(k), h('span', {}, text), right && h('small', {}, right), h('i', { 'aria-hidden': 'true' }, '›')))
			const parts = club.parts()
			return [parts.length > 0 && card($t('In de club'), h('ul', { class: 'menu' }, parts.map(([id, text, right]) => line(id, text, right, () => { club.show(id); under('club') })))),
				card(several() ? $t('Jullie gegevens') : $t('Jouw gegevens'), h('ul', { class: 'menu' }, Object.entries(OWN).filter(([, x]) => !x[3] || x[3]()).map(([id, [text, , right, , pic]]) => line(pic, text, right?.(), () => { own = id; under('card') }))))]
		}, () => $t('Meer')],
		club: [$t('Meer'), club.body, () => club.title()],
		card: [$t('Meer'), () => since && ['me', 'follow', 'claims'].includes(own) ? [card(null, h('p', {}, $t('Dit staat niet op je gsm. Het kan zodra er weer internet is.')))] : OWN[own][1](person()), () => OWN[own][0]],
	}
	// The pages under "Meer": name, what it shows, what the menu says beside it, when it is there, sign.
	const OWN = {
		me: [$t('Gegevens'), (p) => {
			const c = p.card, fact = (a, b) => b && h('div', {}, h('dt', {}, a), h('dd', {}, b))
			const edit = async () => {
				const inputs = { mobile: h('input', { type: 'tel', autocomplete: 'tel', maxlength: 40 }), phone: h('input', { type: 'tel', maxlength: 40 }), address: h('input', { autocomplete: 'street-address', maxlength: 200 }), postcode: h('input', { autocomplete: 'postal-code', inputmode: 'numeric', maxlength: 12 }), city: h('input', { autocomplete: 'address-level2', maxlength: 100 }) }
				for (const [k, i] of Object.entries(inputs)) i.value = c[k] || ''
				sheet($t`Gegevens van ${p.first}`, [h('label', {}, $t('Gsm'), inputs.mobile), h('label', {}, $t('Telefoon'), inputs.phone), h('label', {}, $t('Straat en nummer'), inputs.address), h('div', { class: 'two' }, h('label', {}, $t('Postcode'), inputs.postcode), h('label', {}, $t('Gemeente'), inputs.city))],
					(close) => btn($t('Bewaren'), async () => { update(await api('POST', 'card', { player: p.id, values: Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])) }), $t('Bewaard.')); close() }, { class: 'main wide' }))
			}
			const contact = [fact($t('Gsm'), c.mobile), fact($t('Telefoon'), c.phone), fact($t('Adres'), [c.address, [c.postcode, c.city].filter(Boolean).join(' ')].filter(Boolean).join('\n')), fact($t('E-mailadres'), p.email.join('\n'))].filter(Boolean)
			return [
				card($t('Contact'), contact.length ? h('dl', {}, contact) : h('p', {}, $t('Nog niets ingevuld.')), btn($t('Wijzigen'), edit), h('p', { class: 'small' }, $t('Een ander e-mailadres? Geef het door aan het bestuur, want daarmee meld je je aan.'))),
				card($t('Speler'), h('dl', {}, fact($t('Geboortedatum'), p.birth_date && full(p.birth_date)), fact($t('Statuut'), $tx(p.membership)), fact($t('Klassement'), p.ranking), fact($t('Federatienummer'), p.number)), h('p', { class: 'small' }, $t('Klopt er iets niet? Laat het weten aan het bestuur.'))),
				card($t('Toestemmingen'), p.decides ? h('ul', {}, p.consents.map((x) => row(null, $tx(x.text), null, yesNo(p, x)))) : h('p', {}, p.minor ? $t('Voor een minderjarig lid kiest een ouder of voogd. Staat je e-mailadres nog niet bij de ouders? Vraag het aan het bestuur.') : $t`${p.first} is meerderjarig en kiest dit zelf.`))]
		}, null, null, 'card'],
		fee: [$t('Lidgeld'), (p) => [card(null, p.fees.length ? h('ul', {}, p.fees.map((f) => row(null, `${f.name} ${f.season}`, [euro(f.amount), f.paid_on && $t`betaald op ${full(f.paid_on)}`], f.open && f.left > 0 ? btn($t('Betalen'), async () => pay(p, f), { class: 'main' }) : [h('span', { class: 'tag' }, $t('Betaald')), more.attest(f)]))) : h('p', {}, $t('Er is geen lidgeld aangerekend.')), me.attest && p.fees.some((f) => !f.open) && h('p', { class: 'small' }, $t('Met het attest vraag je een tegemoetkoming aan bij je ziekenfonds.')))], () => { const left = me.people.flatMap((p) => p.fees).reduce((t, f) => t + (f.open ? Math.max(0, f.left) : 0), 0); return left > 0 ? $t`${euro(left)} te betalen` : me.people.some((p) => p.fees.length) ? $t('Betaald') : '' }, null, 'fee'],
		claims: [$t('Onkostennota’s'), () => [more.claims()], null, () => !!more.claims(), 'claims'],
		follow: [$t('Van je trainer'), (p) => { const list = followCards(p, true); return list.length ? list : [card(null, h('p', {}, $t('Er staat nog niets.')))] }, null, () => me.people.some((p) => followCards(p).length), 'follow'],
		device: [$t('Taal, meldingen en toestellen'), () => [
				card($t('Taal'), $langs(h)),
				pushCard(),
				card($t('Dit toestel'), h('p', {}, $t('Je blijft op dit toestel aangemeld.')), h('p', { class: 'small' }, $t('Je agenda en je club staan ook op dit toestel, zodat je ze zonder internet kan lezen. Afmelden wist dat.')), h('div', { class: 'row' }, btn($t('Nog een toestel aanmelden'), async () => {
					const { code } = await api('POST', 'again')
					sheet($t('Nog een toestel aanmelden'), [h('p', {}, $t('Open op het andere toestel dit adres en geef de code in. De code werkt 30 minuten.')), h('p', {}, h('strong', {}, location.origin + location.pathname)), h('p', { style: 'font-size:30px;font-weight:700;letter-spacing:2px' }, code)])
				}), board(), set.coaches && !set.trainer && !me.trainer && btn($t('Ook trainer?'), async () => another()), btn($t('Afmelden'), async () => { if (!set.trainer) await coach.empty(); await api('POST', 'out'); stay(true); me = null; hold(null); if (!set.trainer) { await coach.clear(); return door() } role = 'trainer'; if (!coach.ready()) await coach.load(); draw() })))], () => SUPPORT ? me.push.on ? $t('Aan') : $t('Uit') : '', null, 'device'],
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
			box.replaceChildren(h('header', { class: 'top' }, coach.under() ? h('button', { type: 'button', class: 'up', onclick: up }, $t('‹ Terug')) : roles(), h('p', {}, coach.sub()), h('h1', {}, coach.title())), h('main', {}, coach.body()))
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
			h('header', { class: 'top' }, !low && roles(), low ? h('button', { type: 'button', class: 'up', onclick: () => { if (history.state?.under) history.back(); else { page = 'more'; draw(); scrollTo(0, 0) } } }, $t('‹ Meer')) : h('p', {}, page === 'start' ? big(day(today())) : me.club), h('h1', {}, title()), page === 'card' && ['me', 'fee', 'follow'].includes(own) && several() && h('div', { class: 'who' }, me.people.map((x) => h('button', { type: 'button', 'aria-pressed': String(x === p), onclick: () => { who = x.id; draw() } }, x.first)))),
			h('main', {}, off && since ? h('p', { class: 'off', role: 'status' }, $t`Geen internet. Dit is van ${new Intl.DateTimeFormat($loc, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }).format(new Date(since))}.`) : null, body().filter(Boolean)),
			h('nav', { 'aria-label': $t('Menu') }, Object.entries(PAGES).filter(([k]) => !['club', 'card'].includes(k) && (k !== 'sport' || me.competition?.teams.length) && (k !== 'chat' || me.chat !== null)).map(([k, [text]]) => h('button', { type: 'button', 'aria-current': page === k || (low && k === 'more') ? 'page' : null, onclick: () => { page = k; draw(); scrollTo(0, 0) } }, h('span', {}, icon(k), k === 'chat' && h('b', { class: 'new', hidden: !me.chat }, me.chat > 99 ? '99+' : String(me.chat))), text))))
		scrollTo(0, y)
	}
	let off = false // the club could not be reached
	/** Nobody is filling something in, so the page may change. */
	const calm = () => !room && role === 'me' && !document.querySelector('dialog') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
	const load = async () => { me = await api('GET', 'me'); off = false; if (!room && role === 'me') draw(); warm() }
	/** Asks the club again, and draws only when something changed. */
	const renew = async () => {
		const old = me, was = off
		try { me = await api('GET', 'me'); off = false } catch (e) { if (!e.offline || !since) throw e; off = true }
		if ((me !== old || was !== off) && calm()) draw()
		warm()
	}
	let packing = false
	/** Puts the trainings on this phone; for who is no trainer only the page itself, when it is quiet (see keep.js). */
	const warm = () => {
		if (set.trainer || me?.trainer) return void coach.load().catch(() => {})
		if (!me || packing) return
		packing = true
		setTimeout(() => { if (me) window.ttcPack.page(set).catch(() => { packing = false }) }, 3000)
	}
	const failed = (e) => { if (!e.out) box.replaceChildren(h('div', { class: 'wait' }, h('p', {}, e.message), h('p', { style: 'margin-top:16px' }, btn($t('Opnieuw'), begin)))) }
	/** Opens what someone is on this phone: the own page, else that of the trainer, else the board; else the door. */
	const begin = async () => {
		const at = location.hash.slice(1), code = new URLSearchParams(at).get('code')
		const old = !code && at !== 'trainer' ? held() : null
		if (old) { me = old.me; since = old.at; draw() }
		try { me = await api('GET', 'me', undefined, true); off = false } catch (e) {
			const away = e.offline || e.status >= 500 // the club can't be reached; anything else is its answer
			if (!away) { me = null; since = 0; hold(null) } else if (old) off = true
			if (e.offline && coach.kept() && !code) { role = 'trainer'; await coach.load().catch(() => {}); return draw() }
			if (old && away) { draw(); if (at) { history.replaceState(null, '', location.pathname); jump(at) } return }
			if (!e.out && set.open) return failed(e)
		}
		if (set.account && !code && !stay() && (!me || !set.trainer)) await enterAs().catch(() => {})
		try {
			if (code) { await (me || set.trainer ? enter(code).catch((e) => { history.replaceState(null, '', location.pathname); say(e.message, true) }) : door()); if (!me && !set.trainer) return }
			else if ((set.trainer || me?.trainer) && (!me || at === 'trainer')) { await coach.load(); role = 'trainer'; history.replaceState(null, '', location.pathname); return draw() }
			if (role === 'trainer') return
			if (!me) return set.staff && at !== 'lid' ? location.replace(set.board) : door()
		} catch (e) { return failed(e) }
		if (!old || calm()) draw()
		if (at && !code) { history.replaceState(null, '', location.pathname); jump(at) }
		pushSame().catch(() => {})
		warm()
	}
	begin()
	// Back after a while: show what changed meanwhile, but never under someone's hands.
	document.addEventListener('visibilitychange', () => { if (document.hidden || document.querySelector('dialog')) return; if (role === 'trainer') coach.load().then(draw).catch(() => {}); else if (me) renew().catch(() => {}) })
	addEventListener('online', () => { if (me && off) renew().catch(() => {}) })
})()
