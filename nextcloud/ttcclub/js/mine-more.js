/* What members and parents do beside their card: expense notes, orders, helping, transport, the certificate. Used by mine.js. */
window.ttcMineMore = (k) => {
	'use strict'
	const { h, api, set, say, btn, sheet, copy, card, row, date, day, full, big, today, euro, update, several, me } = k
	const order = window.ttcOrder(h)
	const first = (id) => me().people.find((p) => p.id === id)?.first || ''

	/** A file that only this page may read: shared on a phone, so that it can go to an app or a mail; else downloaded. */
	const file = async (path, name, open = false) => {
		let res
		try { res = await fetch(set.base + '/api/' + path, { headers: { 'X-Mijn': '1' }, credentials: 'same-origin' }) } catch { throw new Error($t('Geen verbinding. Probeer opnieuw.')) }
		if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || $t('Dat lukte niet. Probeer opnieuw.'))
		const blob = await res.blob()
		if (open && blob.type.startsWith('image/')) {
			const url = URL.createObjectURL(blob)
			sheet(name, h('img', { src: url, alt: $t('Ticket'), style: 'max-width:100%;border-radius:12px' }))
			return
		}
		const f = new File([blob], name, { type: blob.type })
		if (/iPhone|iPad|Android/.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) {
			try { await navigator.share({ files: [f] }) } catch (e) { if (e.name !== 'AbortError') throw new Error($t('Delen lukte niet. Probeer opnieuw.')) }
			return
		}
		const a = h('a', { href: URL.createObjectURL(blob), download: name })
		document.body.append(a); a.click(); a.remove()
	}

	// --- expense notes ---
	/** A photo made smaller, so that sending it does not take long; a pdf as it is. */
	const shrink = async (f) => {
		const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(new Error($t('Dit bestand kan niet gelezen worden.'))); r.readAsDataURL(blob) })
		if (f.type === 'application/pdf') { if (f.size > 5000000) throw new Error($t('Dit bestand is te groot. Neem hoogstens 5 MB.')); return base64(f) }
		const url = URL.createObjectURL(f), img = new Image()
		try {
			await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error($t('Deze foto kan niet gelezen worden. Neem een nieuwe foto van het ticket.'))); img.src = url })
			const by = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas')
			c.width = Math.max(1, Math.round(img.naturalWidth * by)); c.height = Math.max(1, Math.round(img.naturalHeight * by))
			const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height)
			return base64(await new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error($t('Deze foto kan niet gelezen worden.'))), 'image/jpeg', 0.82)))
		} finally { URL.revokeObjectURL(url) }
	}
	const cents = (t) => { const m = t.trim().replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'); if (!/^\d+(\.\d{1,2})?$/.test(m)) throw new Error($t('Vul een geldig bedrag in, bijvoorbeeld 12,50.')); return Math.round(Number(m) * 100) }
	const claimNew = () => {
		const list = me().claims.list, mine = me().people.filter((p) => p.is === 'parent' || !p.minor)
		const what = h('input', { maxlength: 250 }), on = h('input', { type: 'date', max: today(), value: today() }), sum = h('input', { inputmode: 'decimal', placeholder: '0,00' }), iban = h('input', { maxlength: 42, autocapitalize: 'characters', placeholder: $t('BE00 0000 0000 0000'), value: list[0]?.iban?.replace(/(.{4})(?=.)/g, '$1 ') || '' })
		const pic = h('input', { type: 'file', accept: 'image/*,application/pdf' }), pick = h('select', {}, mine.map((p) => h('option', { value: p.id }, p.is === 'parent' ? $t`Ouder van ${p.first}` : p.name)))
		sheet($t('Onkostennota indienen'), [h('p', {}, $t('Heb je iets betaald voor de club? Neem een foto van het ticket. De penningmeester betaalt je terug.')), h('label', {}, $t('Foto of pdf van het ticket'), pic), h('label', {}, $t('Waarvoor was het?'), what), h('div', { class: 'two even' }, h('label', {}, $t('Bedrag'), sum), h('label', {}, $t('Datum'), on)), h('label', {}, $t('Je rekeningnummer'), iban), mine.length > 1 && h('label', {}, $t('Wie dient dit in?'), pick)], (close) => btn($t('Indienen'), async () => {
			if (!pic.files[0]) throw new Error($t('Voeg een foto of pdf van het ticket toe.'))
			const note = { description: what.value, day: on.value, cents: cents(sum.value), iban: iban.value, file: await shrink(pic.files[0]) }
			update(await api('POST', 'claim', { player: pick.value, note }), $t('Ingediend. Je krijgt bericht als de nota behandeld is.'))
			close()
		}, { class: 'main wide' }))
	}
	const STATE = { submitted: ['wait2', $t('Ingediend')], approved: ['', $t('Goedgekeurd')], paid: ['', $t('Betaald')], rejected: ['off', $t('Geweigerd')] }
	const claims = () => {
		const c = me().claims
		if (!c || (!c.list.length && !me().people.some((p) => p.is === 'parent' || !p.minor))) return null
		const line = (x) => row(null, x.description, [`${euro(x.cents)}, ${full(x.day)}`, x.paid_on && $t`Betaald op ${full(x.paid_on)}`, x.answer], [h('span', { class: 'tag ' + STATE[x.status][0] }, STATE[x.status][1]), btn($t('Bekijken'), async () => claim(x))])
		return card(null, c.list.length ? h('ul', {}, c.list.slice(0, 3).map(line)) : h('p', {}, $t('Heb je iets betaald voor de club? Dien hier je ticket in.')), c.list.length > 3 && h('details', {}, h('summary', {}, $t`Alle ${c.list.length} tonen`), h('ul', { class: 'more' }, c.list.slice(3).map(line))), c.open && btn($t('Nota indienen'), async () => claimNew(), { class: 'main' }))
	}
	const claim = (x) => sheet(x.description, [h('p', {}, `${euro(x.cents)}, ${full(x.day)}`), h('div', {}, h('span', { class: 'tag ' + STATE[x.status][0] }, STATE[x.status][1])), x.answer && h('p', { class: 'details' }, x.answer)], (close) => [btn($t('Ticket bekijken'), async () => file(`claim/${x.id}/file`, x.file === 'pdf' ? 'ticket.pdf' : $t('Ticket'), true), { class: 'wide' }),
		x.status === 'submitted' && btn($t('Nota intrekken'), async () => { update(await api('POST', `claim/${x.id}/back`), $t('De nota is weg.')); close() }, { class: 'wide' })])

	// --- orders ---
	const orderNew = (m) => { const close = sheet(m.title, [h('p', {}, $t`${big(day(m.day))}. Bestellen kan tot en met ${day(m.until)}.`), order.form(m, { name: me().people.find((p) => p.is === 'self' && !p.minor)?.name || '', send: async (o) => { const got = await api('POST', 'order', { token: m.token, order: o }); update(got.me); close(); orderShow(m, got.placed, true) } })]) }
	const orderShow = (m, o, fresh = false) => sheet(fresh ? $t('Bedankt voor je bestelling') : $t`Bestelling ${o.name}`, [h('p', {}, `${m.title}, ${day(m.day)}`), order.receipt(o, copy), h('p', { class: 'small' }, $t('Iets wijzigen of annuleren? Laat het weten aan het bestuur.'))])
	const orders = () => me().orders.map((m) => card(null, h('div', { class: 'row' }, date(m.day), h('div', { class: 'text' }, h('strong', {}, m.title), h('span', {}, m.open ? $t`Bestellen tot en met ${day(m.until, { day: 'numeric', month: 'long' })}` : $t('Bestellen is afgesloten'))), m.open && btn(m.mine.length ? $t('Nog bestellen') : $t('Bestellen'), async () => orderNew(m), m.mine.length ? {} : { class: 'main' })),
		m.mine.length > 0 && h('ul', { class: 'plain' }, m.mine.map((o) => row(null, o.name, [o.lines.map((l) => `${l.n} × ${l.name}`).join(', '), euro(o.cents)], [h('span', { class: 'tag ' + (o.status === 'paid' ? '' : 'wait2') }, o.status === 'paid' ? $t('Betaald') : $t('Te betalen')), btn($t('Bekijken'), async () => orderShow(m, o))])))))

	// --- helping ---
	const answer = async (e, p, reply, close) => {
		if (reply === 'no') { update(await api('POST', 'call', { event: e.id, player: p.id, reply }), $t('Bedankt om te antwoorden.')); return close?.() }
		const i = h('input', { maxlength: 300 })
		sheet($t`${p.first} wil helpen`, h('label', {}, $t('Wanneer of met wat? (mag leeg blijven)'), i), (shut) => btn($t('Doorgeven'), async () => { update(await api('POST', 'call', { event: e.id, player: p.id, reply, note: i.value.trim() }), $t('Bedankt! Het bestuur neemt contact op.')); shut(); close?.() }, { class: 'main wide' }))
	}
	/** The call of the board for this event, with yes and no. */
	const call = (e) => {
		const c = me().calls[e.id]
		return c && h('div', { class: 'call' }, h('p', { class: 'details' }, c.text), me().people.map((p) => { const now = c.mine[p.id]?.reply; return h('div', { class: 'row' }, several() && h('strong', { class: 'whose' }, p.first), h('div', { class: 'pick' }, (several() ? [['yes', $t('Wil helpen')], ['no', $t('Kan niet')]] : [['yes', $t('Ik wil helpen')], ['no', $t('Ik kan niet')]]).map(([v, t]) => btn(t, async () => answer(e, p, v), { 'aria-pressed': String(now === v), 'aria-label': `${p.first}: ${t}` })))) }))
	}

	// --- line-up and transport ---
	/** Who drives to an away match. got = the answer of match/{id}; it is drawn again after every change. */
	const rides = (m, got) => {
		if (!got.rides) return null
		const box = h('div', { class: 'rides' })
		const fill = (r) => {
			const mine = me().people.filter((p) => m.mine.some((x) => x.player === p.id) && p.decides), act = async (path, body, text) => { fill((await api('POST', path, { match: m.id, ...body })).rides); say(text) }
			const of = (p) => ({ drives: r.drivers.find((d) => d.player === p.id), rides: r.drivers.find((d) => d.with.some((w) => w.player === p.id)), asks: r.asks.some((a) => a.player === p.id) })
			const drive = (p, was) => {
				const seats = h('select', {}, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: n }, String(n)))), note = h('input', { maxlength: 200, value: was?.note || '', placeholder: $t('Bijvoorbeeld: 18.45 uur aan de zaal') })
				seats.value = String(was?.seats || 3)
				sheet($t`${p.first} rijdt`, [h('label', {}, $t('Hoeveel mensen kunnen mee?'), seats), h('label', {}, $t('Waar en wanneer vertrek je?'), note)], (close) => btn($t('Bewaren'), async () => { await act('ride', { player: p.id, kind: 'offer', seats: Number(seats.value), note: note.value.trim() }, $t('Bedankt om te rijden.')); close() }, { class: 'main wide' }))
			}
			box.replaceChildren(h('div', {}, h('h3', {}, $t('Vervoer')),
				r.drivers.length || r.asks.length ? h('ul', { class: 'plain' }, r.drivers.map((d) => row(null, $t`${d.name} rijdt`, [d.note, d.with.length > 0 && $t`Rijdt mee: ${d.with.map((w) => w.name).join(', ')}`, d.left ? $t`Nog ${d.left} ${d.left === 1 ? $t('plaats') : $t('plaatsen')}` : $t('De auto is vol')],
					d.left > 0 && h('div', { class: 'pick' }, mine.filter((p) => !of(p).drives && of(p).rides !== d).map((p) => btn(mine.length > 1 ? $t`${p.first} rijdt mee` : $t('Meerijden'), async () => act('seat', { player: p.id, driver: d.player }, $t('Je plaats is genoteerd.'))))))), r.asks.map((a) => row(null, $t`${a.name} zoekt vervoer`, a.note, null))) : h('p', {}, $t('Nog niemand gaf door dat die rijdt.')),
				mine.map((p) => { const x = of(p), t = mine.length > 1 ? `${p.first}: ` : ''; return h('div', { class: 'row' },
					btn(big(t + (x.drives ? $t('rit wijzigen') : $t('ik rijd'))), async () => drive(p, x.drives), { class: x.drives || x.rides ? '' : 'main' }), !x.drives && !x.rides && !x.asks && btn(big(t + $t('ik zoek vervoer')), async () => act('ride', { player: p.id, kind: 'ask' }, $t('Genoteerd. Je ploeg ziet dit.'))),
					(x.drives || x.asks) && btn(big(t + (x.drives ? $t('toch niet rijden') : $t('niet meer nodig'))), async () => act('ride', { player: p.id, kind: 'none' }, $t('Bewaard.'))), x.rides && btn(big(t + $t('niet meer meerijden')), async () => act('seat', { player: p.id }, $t('Bewaard.')))) }),
				!mine.length && m.mine.length > 0 && h('p', { class: 'small' }, $t('Voor een minderjarige speler regelt een ouder het vervoer.'))))
		}
		fill(got.rides)
		return box
	}
	const DAYS = [$t('Maandag'), $t('Dinsdag'), $t('Woensdag'), $t('Donderdag'), $t('Vrijdag'), $t('Zaterdag'), $t('Zondag')]
	const wish = (p) => {
		const w = me().wishes[p.id]
		if (!w) return null
		return row(null, several() ? $t`Vaste dagen van ${p.first}` : $t('Vaste dagen'), [w.never.length ? $t`Speelt nooit op ${w.never.map((n) => DAYS[n - 1].toLowerCase()).join(', ')}` : $t('Kan op alle dagen spelen'), w.note], btn($t('Wijzigen'), async () => {
			const boxes = DAYS.map((_, n) => h('input', { type: 'checkbox', checked: w.never.includes(n + 1) })), note = h('input', { maxlength: 200, value: w.note || '' })
			sheet($t('Wanneer speel je nooit?'), [h('p', {}, $t('Wie de ploeg opstelt, houdt daar rekening mee.')), h('div', { class: 'ticks' }, DAYS.map((d, n) => h('label', { class: 'tick' }, boxes[n], d))), h('label', {}, $t('Bericht (mag leeg blijven)'), note)], (close) => btn($t('Bewaren'), async () => { update(await api('POST', 'wish', { player: p.id, days: boxes.flatMap((b, n) => b.checked ? [n + 1] : []), note: note.value.trim() }), $t('Bewaard.')); close() }, { class: 'main wide' }))
		}, { class: 'soft', 'aria-label': $t`Vaste dagen van ${p.first} wijzigen` }))
	}
	// --- being away: a day or a period ---
	const gone = window.ttcAway(h)
	const awayForm = (p, a) => {
		const f = gone.form(a)
		sheet(a ? $t('Afwezigheid wijzigen') : several() ? $t`${p.first} is er niet` : $t('Ik ben er niet'), [f.el, h('p', { class: 'small' }, $t('Je trainer ziet dit bij de trainingen en de opstelling. Je kan bij elke training of wedstrijd nog altijd apart antwoorden.'))], (close) => [
			btn($t('Bewaren'), async () => { update(await api('POST', 'away', { player: p.id, id: a?.id || '', values: f.value() }), $t('Bewaard.')); close() }, { class: 'main wide' }), a && btn($t('Wissen'), async () => { update(await api('POST', `away/${a.id}/delete`, { player: p.id }), $t('Gewist.')); close() }, { class: 'wide' })])
	}
	const away = () => {
		const a = me().away, people = me().people.filter((p) => a?.who.includes(p.id))
		if (!people.length) return null
		const fixed = me().people.map(wish).filter(Boolean), one = people.length === 1
		return card(null, h('div', { class: 'row' }, h('h2', { class: 'text' }, $t('Afwezig')), people.map((p) => btn(one && !several() ? $t('Ik ben er niet') : $t`${p.first} is er niet`, async () => awayForm(p, null)))),
			(a.list.length > 0 || fixed.length > 0) && h('ul', { class: 'lines' }, a.list.map((x) => row(null, big(gone.days(x)), [several() && first(x.player), ...gone.text(x)].filter(Boolean), btn($t('Wijzigen'), async () => awayForm(people.find((p) => p.id === x.player), x), { class: 'soft' }))), fixed))
	}
	const attest = (f) => me().attest && !f.open && f.paid_on && btn($t('Attest'), async () => file(`attest/${f.id}`, $t`attest-lidgeld-${f.season || ''}.pdf`), { 'aria-label': $t`Attest voor je ziekenfonds, ${f.season}` })
	return { claims, orders, call, rides, away, attest }
}
