/* The club for members and parents: plain JavaScript, no build step. Text always goes in as text, never as HTML. */
(() => {
	'use strict'
	const set = document.body.dataset
	const box = document.getElementById('app')
	let me = null
	let who = null // the member that "Gegevens" shows
	let page = 'start'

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
	const api = async (method, path, body) => {
		let res
		try {
			res = await fetch(set.base + '/api/' + path, { method, headers: { 'X-Mijn': '1', 'Content-Type': 'application/json', Accept: 'application/json' }, credentials: 'same-origin', body: body && JSON.stringify(body) })
		} catch { throw new Error('Geen verbinding. Probeer opnieuw.') }
		const json = await res.json().catch(() => null)
		if (res.status === 401) { me = null; door(); throw Object.assign(new Error('Meld je opnieuw aan.'), { out: true }) }
		if (res.status === 429) throw new Error('Dat waren veel pogingen. Wacht enkele minuten en probeer opnieuw.')
		if (!res.ok || !json) throw new Error(json?.error || 'Dat lukte niet. Probeer opnieuw.')
		return json
	}
	const euro = (c) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(c / 100)
	const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat('nl-BE', { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
	const full = (d) => day(d, { day: 'numeric', month: 'long', year: 'numeric' })
	const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' }).format(new Date())
	const big = (t) => t.charAt(0).toUpperCase() + t.slice(1)
	const ICONS = { start: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', agenda: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', card: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.5-6 8-6s8 2 8 6' }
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
		if (!set.open) form = h('p', {}, 'De toegang voor leden staat nog niet open. Vraag het aan het bestuur.')
		else if (step === 'mail') {
			const input = h('input', { type: 'email', required: true, autocomplete: 'email', value: mail })
			const [err, b, go] = send('Stuur mij een code', async () => { await api('POST', 'code', { email: input.value }); door('sent', input.value) })
			form = h('form', { onsubmit: go }, h('label', {}, 'Je e-mailadres bij de club', input), err, b, h('button', { type: 'button', class: 'link', onclick: () => door('code') }, 'Ik heb al een code'))
		} else {
			const input = h('input', { class: 'code', required: true, maxlength: 12, autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX', value: given })
			const [err, b, go] = send('Aanmelden', async () => {
				await api('POST', 'enter', { code: input.value })
				history.replaceState(null, '', location.pathname)
				await load()
			})
			form = h('form', { onsubmit: go }, step === 'sent' && h('p', {}, `Hoort ${mail} bij een lid of ouder, dan krijg je zo een e-mail met je code. Kijk ook bij de ongewenste e-mails.`),
				h('label', {}, step === 'sent' ? 'De code uit je mailbox' : 'Je code', input), err, b,
				set.mails ? h('button', { type: 'button', class: 'link', onclick: () => { history.replaceState(null, '', location.pathname); door('mail', mail) } }, 'Stuur mij een code') : h('p', { class: 'small' }, 'Nog geen code? Vraag ze aan het bestuur.'))
		}
		box.replaceChildren(h('div', { class: 'door' }, h('img', { src: set.logo, alt: set.club }), h('h1', {}, 'Welkom bij je club'), h('section', { class: 'card' }, h('h2', {}, 'Lid of ouder'), form),
			h('a', { class: 'button wide staff', href: set.board }, 'Bestuurslid of trainer? Via Nextcloud')))
	}

	// --- pieces ---
	const card = (title, ...kids) => h('section', { class: 'card' }, title && h('h2', {}, title), kids)
	const row = (left, title, under, right) => h('li', { class: 'row' }, left, h('div', { class: 'text' }, h('strong', {}, title), [under].flat().filter(Boolean).map((t) => h('span', {}, t))), right)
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
		sheet(e.title, [h('p', {}, big(day(e.day))), e.details && h('p', { class: 'details' }, e.details), e.rows.length ? list : h('p', {}, 'De taken staan er nog niet op.'), !me.canHelp && h('p', { class: 'small' }, 'Inschrijven als helper doe je nu nog in de Tafeltennis App.')])
	}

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
	const agendaRow = (a) => row(date(a.day), a.title, [[hours(a.start, a.end), a.location].filter(Boolean).join(', '), a.weeks && (a.weeks === 1 ? 'Elke week' : `Om de ${a.weeks} weken`)], null)
	const install = () => {
		if (matchMedia('(display-mode: standalone)').matches || navigator.standalone || localStorage.getItem('ttc-mijn-hint')) return null
		const ios = /iPhone|iPad/.test(navigator.userAgent), android = /Android/.test(navigator.userAgent)
		if (!ios && !android) return null
		return card('Zet je club op je beginscherm', h('p', {}, ios ? 'Tik onderaan in Safari op Delen en kies “Zet op beginscherm”. Open de app dan daar en meld je nog één keer aan. ' + (set.mails ? 'Vraag daarvoor een nieuwe code.' : 'De code van het bestuur werkt op drie toestellen.') : 'Open het menu van je browser en kies “Toevoegen aan startscherm”.'),
			btn('Begrepen', async () => { localStorage.setItem('ttc-mijn-hint', '1'); draw() }))
	}
	const PAGES = {
		start: ['Start', () => {
			const jobs = todo(), next = me.agenda.slice(0, 3), help = me.help.filter((e) => e.rows.some((r) => r.left > 0))
			return [
				jobs.length > 0 && card('Nog te doen', h('ul', {}, jobs)),
				card('Binnenkort', next.length ? h('ul', {}, next.map((a) => { const r = agendaRow(a); const s = signButtons(a); if (s) r.append(s); return r })) : h('p', {}, 'Er staat nog niets op de agenda.')),
				help.length > 0 && card('Helpers gezocht', h('ul', {}, help.map((e) => row(date(e.day), e.title, `Nog ${e.rows.reduce((t, r) => t + r.left, 0)} plaatsen vrij`, btn('Bekijken', async () => helpers(e)))))),
				!jobs.length && me.people.some((p) => p.fees.length) && card(null, h('div', { class: 'row' }, h('div', { class: 'text' }, h('strong', {}, 'Lidgeld')), h('span', { class: 'tag' }, 'Betaald'))),
				install()]
		}, () => me.hello ? `Dag ${me.hello}` : 'Welkom'],
		agenda: ['Agenda', () => {
			const all = [...me.agenda.map((a) => [a.day, a]), ...me.help.map((e) => [e.day, e])].sort((a, b) => a[0].localeCompare(b[0]))
			if (!all.length) return [card(null, h('p', {}, 'Er staat nog niets op de agenda.'))]
			return all.map(([, a]) => h('section', { class: 'card' }, h('div', { class: 'row' }, date(a.day), h('div', { class: 'text' }, h('strong', {}, a.title), h('span', {}, whenOf(a)), a.location && h('span', {}, a.location), a.weeks && h('span', {}, a.weeks === 1 ? 'Elke week' : `Om de ${a.weeks} weken`))),
				a.details && h('p', { class: 'details' }, a.details), a.signup && places(a.signup) && h('p', { class: 'small' }, places(a.signup)), a.signup && signButtons(a), a.rows && btn(me.canHelp ? 'Helpen' : 'Taken bekijken', async () => helpers(a))))
		}, () => 'Agenda'],
		card: ['Gegevens', () => {
			const p = me.people.find((x) => x.id === who) || me.people[0]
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
				card('Lidgeld', p.fees.length ? h('ul', {}, p.fees.map((f) => row(null, `${f.name} ${f.season}`, [euro(f.amount), f.paid_on && `betaald op ${full(f.paid_on)}`], f.open && f.left > 0 ? btn('Betalen', async () => pay(p, f), { class: 'main' }) : h('span', { class: 'tag' }, 'Betaald')))) : h('p', {}, 'Er is geen lidgeld aangerekend.')),
				card('Speler', h('dl', {}, fact('Geboortedatum', p.birth_date && full(p.birth_date)), fact('Statuut', p.membership), fact('Klassement', p.ranking), fact('Federatienummer', p.number)), h('p', { class: 'small' }, 'Klopt er iets niet? Laat het weten aan het bestuur.')),
				card('Toestemmingen', p.decides ? h('ul', {}, p.consents.map((x) => row(null, x.text, null, yesNo(p, x)))) : h('p', {}, p.minor ? 'Voor een minderjarig lid kiest een ouder of voogd. Staat je e-mailadres nog niet bij de ouders? Vraag het aan het bestuur.' : `${p.first} is meerderjarig en kiest dit zelf.`)),
				card('Dit toestel', h('p', {}, 'Je blijft op dit toestel aangemeld.'), h('div', { class: 'row' }, btn('Nog een toestel aanmelden', async () => {
					const { code } = await api('POST', 'again')
					sheet('Nog een toestel aanmelden', [h('p', {}, 'Open op het andere toestel dit adres en geef de code in. De code werkt 30 minuten.'), h('p', {}, h('strong', {}, location.origin + location.pathname)), h('p', { style: 'font-size:30px;font-weight:700;letter-spacing:2px' }, code)])
				}), btn('Afmelden', async () => { await api('POST', 'out'); me = null; door() })))]
		}, () => (me.people.find((x) => x.id === who) || me.people[0]).name],
	}
	const draw = () => {
		const [, body, title] = PAGES[page]
		const p = me.people.find((x) => x.id === who) || me.people[0]
		const y = scrollY
		box.replaceChildren(
			h('header', { class: 'top' }, h('p', {}, page === 'start' ? big(day(today())) : me.club), h('h1', {}, title()), page === 'card' && several() && h('div', { class: 'who' }, me.people.map((x) => h('button', { type: 'button', 'aria-pressed': String(x === p), onclick: () => { who = x.id; draw() } }, x.first)))),
			h('main', {}, body().filter(Boolean)),
			h('nav', { 'aria-label': 'Menu' }, Object.entries(PAGES).map(([k, [text]]) => h('button', { type: 'button', 'aria-current': page === k ? 'page' : null, onclick: () => { page = k; draw(); scrollTo(0, 0) } }, h('span', {}, icon(k)), text))))
		scrollTo(0, y)
	}
	const load = async () => { me = await api('GET', 'me'); draw() }
	const begin = () => load().catch((e) => { if (e.out) return; set.open ? box.replaceChildren(h('div', { class: 'wait' }, h('p', {}, e.message), h('p', { style: 'margin-top:16px' }, btn('Opnieuw', begin)))) : door() })
	begin()
	// Back after a while: show what changed meanwhile, but never under someone's hands.
	document.addEventListener('visibilitychange', () => { if (!document.hidden && me && !document.querySelector('dialog')) load().catch(() => {}) })
})()
