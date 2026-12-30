/* What members and parents do beside their card: expense notes, orders, helping, transport, the certificate. Used by mine.js. */
window.ttcMineMore = (k) => {
	'use strict'
	const { h, api, set, say, btn, sheet, copy, card, row, date, day, full, big, today, euro, update, several, me } = k
	const order = window.ttcOrder(h)
	const first = (id) => me().people.find((p) => p.id === id)?.first || ''

	/** A file that only this page may read: shared on a phone, so that it can go to an app or a mail; else downloaded. */
	const file = async (path, name, open = false) => {
		let res
		try { res = await fetch(set.base + '/api/' + path, { headers: { 'X-Mijn': '1' }, credentials: 'same-origin' }) } catch { throw new Error('Geen verbinding. Probeer opnieuw.') }
		if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Dat lukte niet. Probeer opnieuw.')
		const blob = await res.blob()
		if (open && blob.type.startsWith('image/')) {
			const url = URL.createObjectURL(blob)
			sheet(name, h('img', { src: url, alt: 'Ticket', style: 'max-width:100%;border-radius:12px' }))
			return
		}
		const f = new File([blob], name, { type: blob.type })
		if (/iPhone|iPad|Android/.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) {
			try { await navigator.share({ files: [f] }) } catch (e) { if (e.name !== 'AbortError') throw new Error('Delen lukte niet. Probeer opnieuw.') }
			return
		}
		const a = h('a', { href: URL.createObjectURL(blob), download: name })
		document.body.append(a); a.click(); a.remove()
	}

	// --- expense notes ---
	/** A photo made smaller, so that sending it does not take long; a pdf as it is. */
	const shrink = async (f) => {
		const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(new Error('Dit bestand kan niet gelezen worden.')); r.readAsDataURL(blob) })
		if (f.type === 'application/pdf') { if (f.size > 5000000) throw new Error('Dit bestand is te groot. Neem hoogstens 5 MB.'); return base64(f) }
		const url = URL.createObjectURL(f), img = new Image()
		try {
			await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('Deze foto kan niet gelezen worden. Neem een nieuwe foto van het ticket.')); img.src = url })
			const by = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas')
			c.width = Math.max(1, Math.round(img.naturalWidth * by)); c.height = Math.max(1, Math.round(img.naturalHeight * by))
			const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height)
			return base64(await new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('Deze foto kan niet gelezen worden.')), 'image/jpeg', 0.82)))
		} finally { URL.revokeObjectURL(url) }
	}
	const cents = (t) => { const m = t.trim().replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'); if (!/^\d+(\.\d{1,2})?$/.test(m)) throw new Error('Vul een geldig bedrag in, bijvoorbeeld 12,50.'); return Math.round(Number(m) * 100) }
	const claimNew = () => {
		const list = me().claims.list, mine = me().people.filter((p) => p.is === 'parent' || !p.minor)
		const what = h('input', { maxlength: 250 }), on = h('input', { type: 'date', max: today(), value: today() }), sum = h('input', { inputmode: 'decimal', placeholder: '0,00' }), iban = h('input', { maxlength: 42, autocapitalize: 'characters', placeholder: 'BE00 0000 0000 0000', value: list[0]?.iban?.replace(/(.{4})(?=.)/g, '$1 ') || '' })
		const pic = h('input', { type: 'file', accept: 'image/*,application/pdf' }), pick = h('select', {}, mine.map((p) => h('option', { value: p.id }, p.is === 'parent' ? `Ouder van ${p.first}` : p.name)))
		sheet('Onkostennota indienen', [h('p', {}, 'Heb je iets betaald voor de club? Neem een foto van het ticket. De penningmeester betaalt je terug.'), h('label', {}, 'Foto of pdf van het ticket', pic), h('label', {}, 'Waarvoor was het?', what), h('div', { class: 'two even' }, h('label', {}, 'Bedrag', sum), h('label', {}, 'Datum', on)), h('label', {}, 'Je rekeningnummer', iban), mine.length > 1 && h('label', {}, 'Wie dient dit in?', pick)], (close) => btn('Indienen', async () => {
			if (!pic.files[0]) throw new Error('Voeg een foto of pdf van het ticket toe.')
			const note = { description: what.value, day: on.value, cents: cents(sum.value), iban: iban.value, file: await shrink(pic.files[0]) }
			update(await api('POST', 'claim', { player: pick.value, note }), 'Ingediend. Je krijgt bericht als de nota behandeld is.')
			close()
		}, { class: 'main wide' }))
	}
	const STATE = { submitted: ['wait2', 'Ingediend'], approved: ['', 'Goedgekeurd'], paid: ['', 'Betaald'], rejected: ['off', 'Geweigerd'] }
	const claims = () => {
		const c = me().claims
		if (!c || (!c.list.length && !me().people.some((p) => p.is === 'parent' || !p.minor))) return null
		const line = (x) => row(null, x.description, [`${euro(x.cents)}, ${full(x.day)}`, x.paid_on && `Betaald op ${full(x.paid_on)}`, x.answer], [h('span', { class: 'tag ' + STATE[x.status][0] }, STATE[x.status][1]), btn('Bekijken', async () => claim(x))])
		return card('Onkostennota’s', c.list.length ? h('ul', {}, c.list.slice(0, 3).map(line)) : h('p', {}, 'Heb je iets betaald voor de club? Dien hier je ticket in.'), c.list.length > 3 && h('details', {}, h('summary', {}, `Alle ${c.list.length} tonen`), h('ul', { class: 'more' }, c.list.slice(3).map(line))), c.open && btn('Nota indienen', async () => claimNew(), { class: 'main' }))
	}
	const claim = (x) => sheet(x.description, [h('p', {}, `${euro(x.cents)}, ${full(x.day)}`), h('div', {}, h('span', { class: 'tag ' + STATE[x.status][0] }, STATE[x.status][1])), x.answer && h('p', { class: 'details' }, x.answer)], (close) => [btn('Ticket bekijken', async () => file(`claim/${x.id}/file`, x.file === 'pdf' ? 'ticket.pdf' : 'Ticket', true), { class: 'wide' }),
		x.status === 'submitted' && btn('Nota intrekken', async () => { update(await api('POST', `claim/${x.id}/back`), 'De nota is weg.'); close() }, { class: 'wide' })])

	// --- orders ---
	const orderNew = (m) => { const close = sheet(m.title, [h('p', {}, `${big(day(m.day))}. Bestellen kan tot en met ${day(m.until)}.`), order.form(m, { name: me().people.find((p) => p.is === 'self' && !p.minor)?.name || '', send: async (o) => { const got = await api('POST', 'order', { token: m.token, order: o }); update(got.me); close(); orderShow(m, got.placed, true) } })]) }
	const orderShow = (m, o, fresh = false) => sheet(fresh ? 'Bedankt voor je bestelling' : `Bestelling ${o.name}`, [h('p', {}, `${m.title}, ${day(m.day)}`), order.receipt(o, copy), h('p', { class: 'small' }, 'Iets wijzigen of annuleren? Laat het weten aan het bestuur.')])
	const orders = () => me().orders.map((m) => card(null, h('div', { class: 'row' }, date(m.day), h('div', { class: 'text' }, h('strong', {}, m.title), h('span', {}, m.open ? `Bestellen tot en met ${day(m.until, { day: 'numeric', month: 'long' })}` : 'Bestellen is afgesloten')), m.open && btn(m.mine.length ? 'Nog bestellen' : 'Bestellen', async () => orderNew(m), m.mine.length ? {} : { class: 'main' })),
		m.mine.length > 0 && h('ul', { class: 'plain' }, m.mine.map((o) => row(null, o.name, [o.lines.map((l) => `${l.n} × ${l.name}`).join(', '), euro(o.cents)], [h('span', { class: 'tag ' + (o.status === 'paid' ? '' : 'wait2') }, o.status === 'paid' ? 'Betaald' : 'Te betalen'), btn('Bekijken', async () => orderShow(m, o))])))))

	// --- helping ---
	const answer = async (e, p, reply, close) => {
		if (reply === 'no') { update(await api('POST', 'call', { event: e.id, player: p.id, reply }), 'Bedankt om te antwoorden.'); return close?.() }
		const i = h('input', { maxlength: 300 })
		sheet(`${p.first} wil helpen`, h('label', {}, 'Wanneer of met wat? (mag leeg blijven)', i), (shut) => btn('Doorgeven', async () => { update(await api('POST', 'call', { event: e.id, player: p.id, reply, note: i.value.trim() }), 'Bedankt! Het bestuur neemt contact op.'); shut(); close?.() }, { class: 'main wide' }))
	}
	/** The call of the board for this event, with yes and no. */
	const call = (e) => {
		const c = me().calls[e.id]
		return c && h('div', { class: 'call' }, h('p', { class: 'details' }, c.text), me().people.map((p) => { const now = c.mine[p.id]?.reply; return h('div', { class: 'row' }, several() && h('strong', { class: 'whose' }, p.first), h('div', { class: 'pick' }, [['yes', 'Ik wil helpen'], ['no', 'Ik kan niet']].map(([v, t]) => btn(several() ? t.replace('Ik wil', 'Wil').replace('Ik kan', 'Kan') : t, async () => answer(e, p, v), { 'aria-pressed': String(now === v), 'aria-label': `${p.first}: ${t}` })))) }))
	}

	// --- line-up and transport ---
	const confirm = (m) => m.mine.filter((x) => x.picked).map((x) => h('div', { class: 'row' }, h('span', { class: 'tag ' + (x.answer === 'no' ? 'off' : '') }, several() ? `${first(x.player)} speelt` : 'Je speelt'), h('div', { class: 'pick' }, [[true, 'Oké'], [false, 'Kan toch niet']].map(([v, t]) => btn(t, async () => {
		const send = async (note) => update(await api('POST', 'confirm', { match: m.id, player: x.player, ok: v, note }), v ? 'Bevestigd.' : 'Doorgegeven aan wie de ploeg opstelt.')
		if (v) return send('')
		const i = h('input', { maxlength: 200 })
		sheet(`${first(x.player)} kan toch niet spelen`, h('label', {}, 'Bericht (mag leeg blijven)', i), (close) => btn('Doorgeven', async () => { await send(i.value.trim()); close() }, { class: 'main wide' }))
	}, { 'aria-pressed': String(x.answer === (v ? 'yes' : 'no')), 'aria-label': `${first(x.player)}: ${t}` })))))
	/** Who drives to an away match. got = the answer of match/{id}; it is drawn again after every change. */
	const rides = (m, got) => {
		if (!got.rides) return null
		const box = h('div', { class: 'rides' })
		const fill = (r) => {
			const mine = me().people.filter((p) => m.mine.some((x) => x.player === p.id) && p.decides), act = async (path, body, text) => { fill((await api('POST', path, { match: m.id, ...body })).rides); say(text) }
			const of = (p) => ({ drives: r.drivers.find((d) => d.player === p.id), rides: r.drivers.find((d) => d.with.some((w) => w.player === p.id)), asks: r.asks.some((a) => a.player === p.id) })
			const drive = (p, was) => {
				const seats = h('select', {}, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: n }, String(n)))), note = h('input', { maxlength: 200, value: was?.note || '', placeholder: 'Bijvoorbeeld: 18.45 uur aan de zaal' })
				seats.value = String(was?.seats || 3)
				sheet(`${p.first} rijdt`, [h('label', {}, 'Hoeveel mensen kunnen mee?', seats), h('label', {}, 'Waar en wanneer vertrek je?', note)], (close) => btn('Bewaren', async () => { await act('ride', { player: p.id, kind: 'offer', seats: Number(seats.value), note: note.value.trim() }, 'Bedankt om te rijden.'); close() }, { class: 'main wide' }))
			}
			box.replaceChildren(h('div', {}, h('h3', {}, 'Vervoer'),
				r.drivers.length || r.asks.length ? h('ul', { class: 'plain' }, r.drivers.map((d) => row(null, `${d.name} rijdt`, [d.note, d.with.length > 0 && `Rijdt mee: ${d.with.map((w) => w.name).join(', ')}`, d.left ? `Nog ${d.left} ${d.left === 1 ? 'plaats' : 'plaatsen'}` : 'De auto is vol'],
					d.left > 0 && h('div', { class: 'pick' }, mine.filter((p) => !of(p).drives && of(p).rides !== d).map((p) => btn(mine.length > 1 ? `${p.first} rijdt mee` : 'Meerijden', async () => act('seat', { player: p.id, driver: d.player }, 'Je plaats is genoteerd.')))))), r.asks.map((a) => row(null, `${a.name} zoekt vervoer`, a.note, null))) : h('p', {}, 'Nog niemand gaf door dat die rijdt.'),
				mine.map((p) => { const x = of(p), t = mine.length > 1 ? `${p.first}: ` : ''; return h('div', { class: 'row' },
					btn(big(t + (x.drives ? 'rit wijzigen' : 'ik rijd')), async () => drive(p, x.drives), { class: x.drives || x.rides ? '' : 'main' }), !x.drives && !x.rides && !x.asks && btn(big(t + 'ik zoek vervoer'), async () => act('ride', { player: p.id, kind: 'ask' }, 'Genoteerd. Je ploeg ziet dit.')),
					(x.drives || x.asks) && btn(big(t + (x.drives ? 'toch niet rijden' : 'niet meer nodig')), async () => act('ride', { player: p.id, kind: 'none' }, 'Bewaard.')), x.rides && btn(big(t + 'niet meer meerijden'), async () => act('seat', { player: p.id }, 'Bewaard.'))) }),
				!mine.length && m.mine.length > 0 && h('p', { class: 'small' }, 'Voor een minderjarige speler regelt een ouder het vervoer.')))
		}
		fill(got.rides)
		return box
	}
	const DAYS = ['Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag', 'Zondag']
	const wish = (p) => {
		const w = me().wishes[p.id]
		if (!w) return null
		return card('Wanneer speel je nooit?', h('p', {}, w.never.length ? `Niet op ${w.never.map((n) => DAYS[n - 1].toLowerCase()).join(', ')}.` : 'Je kunt op alle dagen spelen.', w.note && ` ${w.note}`), btn('Wijzigen', async () => {
			const boxes = DAYS.map((_, n) => h('input', { type: 'checkbox', checked: w.never.includes(n + 1) })), note = h('input', { maxlength: 200, value: w.note || '' })
			sheet('Wanneer speel je nooit?', [h('p', {}, 'Wie de ploeg opstelt, houdt daar rekening mee.'), h('div', { class: 'ticks' }, DAYS.map((d, n) => h('label', { class: 'tick' }, boxes[n], d))), h('label', {}, 'Bericht (mag leeg blijven)', note)], (close) => btn('Bewaren', async () => { update(await api('POST', 'wish', { player: p.id, days: boxes.flatMap((b, n) => b.checked ? [n + 1] : []), note: note.value.trim() }), 'Bewaard.'); close() }, { class: 'main wide' }))
		}))
	}
	// --- being away: a day or a period ---
	const gone = window.ttcAway(h)
	const awayForm = (p, a) => {
		const f = gone.form(a)
		sheet(a ? 'Afwezigheid wijzigen' : several() ? `${p.first} is er niet` : 'Ik ben er niet', [f.el, h('p', { class: 'small' }, 'Je trainer ziet dit bij de trainingen en de opstelling. Je kan bij elke training of wedstrijd nog altijd apart antwoorden.')], (close) => [
			btn('Bewaren', async () => { update(await api('POST', 'away', { player: p.id, id: a?.id || '', values: f.value() }), 'Bewaard.'); close() }, { class: 'main wide' }), a && btn('Wissen', async () => { update(await api('POST', `away/${a.id}/delete`, { player: p.id }), 'Gewist.'); close() }, { class: 'wide' })])
	}
	const away = () => {
		const a = me().away, people = me().people.filter((p) => a?.who.includes(p.id))
		if (!people.length) return null
		return card('Afwezig', a.list.length ? h('ul', {}, a.list.map((x) => row(null, big(gone.days(x)), [several() && first(x.player), ...gone.text(x)].filter(Boolean), btn('Wijzigen', async () => awayForm(people.find((p) => p.id === x.player), x))))) : h('p', { class: 'small' }, 'Op reis of verhinderd? Geef een dag of een periode door, dan hoef je niet overal apart te antwoorden.'),
			h('div', { class: 'row' }, people.map((p) => btn(several() ? `${p.first} is er niet` : 'Ik ben er niet', async () => awayForm(p, null)))))
	}
	const attest = (f) => me().attest && !f.open && f.paid_on && btn('Attest', async () => file(`attest/${f.id}`, `attest-lidgeld-${f.season || ''}.pdf`), { 'aria-label': `Attest voor je ziekenfonds, ${f.season}` })
	return { claims, orders, call, confirm, rides, wish, away, attest }
}
