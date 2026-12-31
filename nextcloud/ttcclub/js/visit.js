/* The pages for people without access: becoming a member, and helping at an event. No build step. Text always goes in as text. */
(() => {
	'use strict'
	const set = document.body.dataset, box = document.getElementById('app')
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
		try { res = await fetch(set.at + path, { method, headers: { 'X-Bestellen': '1', 'Content-Type': 'application/json', Accept: 'application/json' }, body: body && JSON.stringify(body) }) } catch { throw new Error($t('Geen verbinding. Probeer opnieuw.')) }
		const json = await res.json().catch(() => null)
		if (res.status === 429) throw new Error($t('Dat waren veel pogingen. Wacht enkele minuten en probeer opnieuw.'))
		if (!res.ok || !json) throw new Error($tx(json?.error) || $t('Dat lukte niet. Probeer opnieuw.'))
		return json
	}
	const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => { const t = new Intl.DateTimeFormat($loc, { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z')); return t[0].toUpperCase() + t.slice(1) }
	const hours = (a, b) => [a, b].filter(Boolean).join($t(' tot '))
	const key = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join(''); return [x.slice(0, 8), x.slice(8, 12), x.slice(12, 16), x.slice(16, 20), x.slice(20)].join('-') }
	const page = (title, ...cards) => { box.replaceChildren(h('header', { class: 'top' }, h('p', {}, set.club), h('h1', {}, title)), h('main', {}, cards.filter(Boolean), $langs(h))); scrollTo(0, 0) }
	const card = (title, ...body) => h('section', { class: 'card' }, title && h('h2', {}, title), body)
	const input = (props) => h('input', { maxlength: 100, ...props })
	// People do not see this field; a program that fills in everything does.
	const trap = () => { const i = h('input', { name: 'website', tabindex: '-1', autocomplete: 'off' }); return [i, h('div', { class: 'vi-off', 'aria-hidden': 'true' }, h('label', {}, $t('Laat dit leeg'), i))] }
	const sending = (text, f) => {
		const error = h('p', { class: 'error', role: 'alert' }), b = h('button', { type: 'submit', class: 'main wide' }, text)
		return { end: [error, b], onsubmit: async (e) => { e.preventDefault(); error.textContent = ''; b.disabled = true; try { await f() } catch (x) { error.textContent = x.message } b.disabled = false } }
	}
	const closed = (text) => card(null, h('p', {}, text))

	/** Signing with a finger or the mouse. */
	const pad = (label) => {
		const c = h('canvas', { width: 900, height: 300, class: 'vi-pad', role: 'img', 'aria-label': label }), x = c.getContext('2d')
		let on = false, used = false
		const wipe = () => { x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 300); used = false }
		const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * 900 / r.width, (e.clientY - r.top) * 300 / r.height] }
		wipe(); x.lineWidth = 6; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#07142f'
		c.addEventListener('pointerdown', (e) => { e.preventDefault(); on = used = true; c.setPointerCapture(e.pointerId); x.beginPath(); x.moveTo(...at(e)); x.lineTo(...at(e)); x.stroke() })
		c.addEventListener('pointermove', (e) => { if (on) { x.lineTo(...at(e)); x.stroke() } })
		for (const n of ['pointerup', 'pointercancel']) c.addEventListener(n, () => { on = false })
		return { el: h('div', {}, h('div', { class: 'row' }, h('strong', { class: 'text' }, label), h('button', { type: 'button', onclick: wipe, 'aria-label': $t`${label}: opnieuw tekenen` }, $t('Opnieuw'))), c), get: () => used ? c.toDataURL('image/jpeg', 0.85).split(',')[1] : '' }
	}
	const signing = (paper, must) => {
		const self = pad($t('Handtekening van het lid')), parent = pad($t('Handtekening van de ouder of voogd')); let young = false
		return { el: h('div', { class: 'vi-more' }, h('h2', {}, must ? $t('Handtekening') : $t('Handtekening (mag ook later)')), h('p', {}, $t('Teken met je vinger. Je handtekening komt op het '), h('a', { href: paper, target: '_blank', rel: 'noopener' }, $t('aansluitingsformulier van de federatie')), $t('. Lees het eerst: wie tekent, aanvaardt de statuten en reglementen die erin staan.')), self.el, parent.el),
			minor: (on) => { young = on; parent.el.hidden = !on }, get: () => ({ self: self.get(), parent: young ? parent.get() : '' }) }
	}
	/** What the federation asks of a new member. */
	const more = () => {
		const f = { sex: h('select', {}, [['', $t('Kies')], ['m', $t('Man')], ['f', $t('Vrouw')], ['x', 'X']].map(([v, t]) => h('option', { value: v }, t))), street: input({ maxlength: 150, autocomplete: 'address-line1' }), house_number: input({ maxlength: 12 }), box: input({ maxlength: 12 }), postcode: input({ maxlength: 12, inputmode: 'numeric', autocomplete: 'postal-code' }), city: input({ autocomplete: 'address-level2' }), nationality: input({ maxlength: 60, value: $t('Belg') }), be_since: input({ maxlength: 30, placeholder: $t('bijvoorbeeld 2019') }), other_federation: input({ maxlength: 80 }), other_ranking: input({ maxlength: 20 }), parent2_email: input({ type: 'email', maxlength: 200 }), g_sport: h('input', { type: 'checkbox' }) }
		const second = h('label', { hidden: true }, $t('E-mailadres van een tweede ouder (mag leeg blijven)'), f.parent2_email), since = h('label', { hidden: true }, $t('Sinds wanneer woon je in België?'), f.be_since)
		f.nationality.addEventListener('input', () => { since.hidden = /^(belg|be$)/i.test(f.nationality.value.trim()) || !f.nationality.value.trim() })
		const el = h('div', { class: 'vi-more' }, h('h2', {}, $t('Voor de aansluiting bij de federatie')), h('label', {}, $t('Geslacht'), f.sex), h('label', {}, $t('Straat'), f.street), h('div', { class: 'vi-half' }, h('label', {}, $t('Nummer'), f.house_number), h('label', {}, $t('Bus'), f.box)), h('div', { class: 'vi-half' }, h('label', {}, $t('Postcode'), f.postcode), h('label', {}, $t('Gemeente'), f.city)), h('label', {}, $t('Nationaliteit'), f.nationality), since, second,
			h('details', {}, h('summary', {}, $t('Speelde je al bij een ander verbond?')), h('div', { class: 'vi-two' }, h('label', {}, $t('Welk verbond?'), f.other_federation), h('label', {}, $t('Klassement daar'), f.other_ranking))), h('label', { class: 'vi-tick' }, f.g_sport, h('span', {}, $t('Ik ben G-sporter (sporten met een beperking)'))))
		return { el, need: (on) => { el.hidden = !on; for (const k of ['sex', 'street', 'house_number', 'postcode', 'city', 'nationality']) f[k].required = on }, minor: (on) => { second.hidden = !on }, get: () => Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.type === 'checkbox' ? i.checked : i.value.trim()])) }
	}
	const rest = async () => {
		const d = await api('GET', '/form'), sign = d.sign && signing(set.at.replace(/\/verder\/.*$/, '/formulier'), d.done)
		if (sign) sign.minor(d.minor)
		const thanks = (r) => page($t('Bedankt!'), card(null, h('p', { class: 'details' }, r.thanks || $t('De club heeft nu alles om de aansluiting in orde te brengen.'))))
		const draw = (only) => {
			const m = more(); m.need(!only); m.minor(d.minor)
			const s = sending(only ? $t('Tekenen') : $t('Bewaren'), async () => thanks(await api('POST', '', { form: { ...(only ? { only: 'sign' } : m.get()), ...(sign ? sign.get() : {}) } })))
			page($t`Welkom, ${d.first}`, card(null, h('p', {}, only ? (d.signed ? $t('Je gegevens zijn ingevuld en je hebt al getekend. Je kunt opnieuw tekenen.') : $t('Je gegevens zijn ingevuld. Je moet alleen nog tekenen.')) : d.done ? $t('Vul alles opnieuw in. Het vorige wordt vervangen.') : $t('Fijn dat je lid wordt. Vul dit nog aan, dan kan de club de aansluiting regelen.')), only && h('button', { type: 'button', onclick: () => draw(false) }, $t('Mijn gegevens opnieuw invullen'))), card(null, h('form', { onsubmit: s.onsubmit }, !only && m.el, sign && sign.el, s.end)))
		}
		draw(d.done && !!sign)
	}

	const join = async () => {
		const d = await api('GET', '/form'), id = key()
		if (!d.open) return page($t('Lid worden'), closed($t('Aanmelden kan nu niet. Heb je een vraag? Neem contact op met de club.')))
		const f = { first_name: input({ required: true, autocomplete: 'given-name' }), last_name: input({ required: true, autocomplete: 'family-name' }), birth_date: input({ type: 'date', required: true, min: '1900-01-01', max: new Date().toISOString().slice(0, 10) }), email: input({ type: 'email', required: true, maxlength: 200, autocomplete: 'email' }), phone: input({ type: 'tel', maxlength: 40, autocomplete: 'tel' }), parent_first: input({}), parent_last: input({}), wish: h('textarea', { rows: 3, maxlength: 1000 }) }
		const [website, hidden] = trap(), agree = h('input', { type: 'checkbox', required: true }), phone = h('span', {}, $t('Telefoon')), parent = h('fieldset', { hidden: true }, h('legend', {}, $t('Ouder of voogd')), h('div', { class: 'vi-two' }, h('label', {}, $t('Voornaam'), f.parent_first), h('label', {}, $t('Naam'), f.parent_last)), h('p', { class: 'small' }, $t('Het e-mailadres en het telefoonnummer zijn die van de ouder.')))
		const extra = more(), sign = d.sign && signing(set.at + '/formulier'); extra.need(true); if (sign) sign.minor(false)
		const young = () => {
			const b = f.birth_date.value, now = new Date(), y = /^\d{4}-/.test(b) && b > `${now.getFullYear() - 18}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
			extra.minor(y); if (sign) sign.minor(y); parent.hidden = !y; phone.textContent = y ? $t('Telefoon van de ouder') : $t('Telefoon')
			for (const i of [f.parent_first, f.parent_last, f.phone]) i.required = y
		}
		f.birth_date.addEventListener('change', young)
		const trial = d.trials.length > 0 && h('select', {}, h('option', { value: '' }, $t('Nu nog niet')), d.trials.map((t) => h('option', { value: t.id }, `${day(t.day, { weekday: 'short', day: 'numeric', month: 'long' })}, ${hours(t.start, t.end)}: ${t.group}`)))
		trial && trial.addEventListener('change', () => { extra.need(!trial.value); if (sign) sign.el.hidden = !!trial.value })
		const s = sending($t('Aanmelden'), async () => {
			const r = await api('POST', '', { form: { key: id, website: website.value, agree: agree.checked, training: trial ? trial.value : '', ...extra.get(), ...(sign && !(trial && trial.value) ? sign.get() : {}), ...Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value.trim()])) } })
			page($t('Bedankt!'), card($t`Welkom, ${f.first_name.value.trim()}`, h('p', { class: 'details' }, r.thanks || $t('We hebben je aanmelding goed ontvangen. Iemand van de club neemt contact met je op.'))),
				r.trial && card($t('Je proefles'), h('p', {}, h('strong', {}, day(r.trial.day)), h('br'), hours(r.trial.start, r.trial.end)), h('p', {}, [r.trial.group, r.trial.location].filter(Boolean).join(', ')), h('p', { class: 'small' }, $t('Kun je toch niet komen? Laat het de club weten.'))))
		})
		page($t('Lid worden'), d.intro && card(null, h('p', { class: 'details' }, d.intro)), card(null, h('form', { onsubmit: s.onsubmit },
			h('div', { class: 'vi-two' }, h('label', {}, $t('Voornaam'), f.first_name), h('label', {}, $t('Naam'), f.last_name)), h('label', {}, $t('Geboortedatum'), f.birth_date), parent, h('label', {}, $t('E-mailadres'), f.email), h('label', {}, phone, f.phone),
			trial && h('label', {}, $t('Wil je eerst eens komen proberen?'), trial), extra.el, sign && sign.el, h('label', {}, $t('Wil je nog iets vertellen? (mag leeg blijven)'), f.wish), hidden,
			h('label', { class: 'vi-tick' }, agree, h('span', {}, $t('De club mag deze gegevens gebruiken om mijn aanmelding te behandelen. Word ik geen lid, dan worden ze ten laatste na een jaar gewist.'))), s.end)))
	}

	const help = async () => {
		const KEEP = 'ttc-help-' + set.at.split('/').pop()
		const kept = () => { try { return JSON.parse(localStorage.getItem(KEEP) || '[]') } catch { return [] } }
		const keep = (list) => { try { localStorage.setItem(KEEP, JSON.stringify(list)) } catch { /* private window */ } }
		const line = (r) => [h('strong', {}, r.task), h('span', {}, `${day(r.day, { weekday: 'long', day: 'numeric', month: 'long' })}, ${hours(r.start, r.end)}`)]
		const draw = async (thanks) => {
			const d = await api('GET', '/form'), mine = kept(), [website, hidden] = trap(), when = day(d.day) + (d.until && d.until !== d.day ? $t` tot ${day(d.until).toLowerCase()}` : '')
			const boxes = d.rows.map((r) => [r, h('input', { type: 'checkbox', value: r.id })])
			const name = input({ required: true, maxlength: 120, autocomplete: 'name' }), phone = input({ type: 'tel', required: true, maxlength: 40, autocomplete: 'tel' }), email = input({ type: 'email', maxlength: 200, autocomplete: 'email' })
			const s = sending($t('Ik help mee'), async () => {
				const r = await api('POST', '', { form: { key: key(), website: website.value, name: name.value.trim(), phone: phone.value.trim(), email: email.value.trim(), needs: boxes.filter(([, b]) => b.checked).map(([x]) => x.id) } })
				keep([...mine, ...r.list]); await draw(true)
			})
			const off = (r) => { const b = h('button', { type: 'button', 'aria-label': $t`${r.task}: toch niet` }, $t('Toch niet')); b.addEventListener('click', async () => { if (!confirm($t`${r.task}: toch niet helpen?`)) return; b.disabled = true; try { await api('POST', `/${r.id}/off`); keep(mine.filter((x) => x.id !== r.id)); await draw() } catch (e) { alert(e.message); b.disabled = false } }); return b }
			page(thanks ? $t('Bedankt om te helpen!') : $t`Help mee: ${d.title}`, mine.length > 0 && card($t('Jij helpt bij'), h('ul', {}, mine.map((r) => h('li', { class: 'row' }, h('div', { class: 'text' }, line(r)), d.open && off(r)))), h('p', { class: 'small' }, $t('Neem een schermafbeelding, dan heb je alles bij de hand.'))),
				(d.info || !thanks) && card(null, h('p', {}, h('strong', {}, when)), d.info && h('p', { class: 'details' }, d.info)),
				!d.open ? closed($t('Inschrijven kan niet meer. Heb je een vraag? Neem contact op met de club.')) : !boxes.length ? closed($t('Alle taken zijn ingevuld. Bedankt om te willen helpen!')) : card(mine.length ? $t('Nog een taak kiezen') : $t('Kies wat je wilt doen'), h('form', { onsubmit: s.onsubmit },
					h('div', { class: 'vi-list' }, boxes.map(([r, b]) => h('label', { class: 'vi-tick' }, b, h('span', {}, line(r), h('span', {}, r.left === 1 ? $t('Nog 1 helper nodig') : $t`Nog ${r.left} helpers nodig`))))),
					h('label', {}, $t('Je naam'), name), h('label', {}, $t('Je telefoonnummer'), phone), h('label', {}, $t('Je e-mailadres (mag leeg blijven)'), email), hidden, h('p', { class: 'small' }, $t('De club gebruikt dit alleen om je te bereiken over dit evenement en wist het drie maanden later.')), s.end)))
		}
		await draw()
	}
	;({ join, rest, help })[set.kind]().catch((e) => page(set.kind === 'help' ? $t('Helpen') : $t('Lid worden'), closed(e.message)))
})()
