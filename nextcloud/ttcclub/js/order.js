/* Ordering meals: the same form for visitors, for members in Mijn and for the board. No build step. Text always goes in as text. */
window.ttcOrder = (h) => {
	'use strict'
	const euro = (c) => new Intl.NumberFormat($loc, { style: 'currency', currency: 'EUR' }).format(c / 100)
	const day = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat($loc, { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
	const key = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join(''); return [x.slice(0, 8), x.slice(8, 12), x.slice(12, 16), x.slice(16, 20), x.slice(20)].join('-') }
	/** send(order) places it and does what comes next. */
	const form = (menu, { name = '', send, text = $t('Bestellen') }) => {
		const id = key(), count = new Map(menu.items.map((i) => [i.id, 0])), sum = h('strong', { 'aria-live': 'polite' }), error = h('p', { class: 'error', role: 'alert' })
		const total = () => { sum.textContent = euro(menu.items.reduce((t, i) => t + i.cents * count.get(i.id), 0)) }
		const dish = (i) => {
			const n = h('output', { 'aria-label': $t`Aantal ${i.name}` }, '0'), less = h('button', { type: 'button', 'aria-label': $t`Een ${i.name} minder`, disabled: true }, '−'), more = h('button', { type: 'button', 'aria-label': $t`Een ${i.name} meer` }, '+')
			const step = (d) => () => { const v = Math.max(0, Math.min(50, count.get(i.id) + d)); count.set(i.id, v); n.textContent = String(v); less.disabled = v === 0; total() }
			less.addEventListener('click', step(-1)); more.addEventListener('click', step(1))
			return h('li', {}, h('span', {}, h('strong', {}, i.name), h('span', {}, euro(i.cents))), h('span', { class: 'or-count' }, less, n, more))
		}
		const shift = menu.shifts.length > 0 && h('select', { required: true }, h('option', { value: '' }, $t('Kies een uur')), menu.shifts.map((s) => h('option', { value: s.id }, s.name)))
		const who = h('input', { required: true, maxlength: 120, autocomplete: 'name', value: name }), phone = h('input', { type: 'tel', maxlength: 40, autocomplete: 'tel' }), mail = h('input', { type: 'email', maxlength: 200, autocomplete: 'email' }), note = h('input', { maxlength: 300 })
		const go = h('button', { type: 'submit', class: 'main wide primary' }, text)
		total()
		return h('form', { class: 'or-form', onsubmit: async (e) => {
			e.preventDefault()
			error.textContent = ''
			go.disabled = true
			try { await send({ key: id, name: who.value, phone: phone.value, email: mail.value, note: note.value, shift: shift ? shift.value : '', count: Object.fromEntries([...count].filter(([, n]) => n > 0)) }) } catch (x) { error.textContent = x.message }
			go.disabled = false
		} }, menu.info && h('p', { class: 'details' }, menu.info), h('ul', { class: 'or-list' }, menu.items.map(dish)), h('p', { class: 'or-sum' }, $t('Totaal '), sum), shift && h('label', {}, $t('Wanneer kom je eten?'), shift), h('label', {}, $t('Naam'), who),
			h('label', {}, $t('Telefoon (mag leeg blijven)'), phone), h('label', {}, $t('E-mailadres (mag leeg blijven)'), mail), h('label', {}, $t('Opmerking (mag leeg blijven)'), note), error, go,
			h('p', { class: 'small ttc-muted' }, $t('Alleen de organisatoren zien je gegevens. Een jaar na het evenement worden ze gewist.')))
	}
	/** What was ordered, and how to pay. */
	const receipt = (o, copy = () => null) => h('div', { class: 'or-receipt' }, h('ul', { class: 'or-list' }, o.lines.map((l) => h('li', {}, h('span', {}, `${l.n} × ${l.name}`), h('span', {}, euro(l.n * l.cents)))), h('li', {}, h('strong', {}, $t('Totaal')), h('strong', {}, euro(o.cents)))),
		o.shift && h('p', {}, $t`Uur: ${o.shift}`), o.note && h('p', {}, $t`Opmerking: ${o.note}`),
		o.status === 'paid' ? h('p', {}, h('span', { class: 'tag ttc-tag ok' }, $t('Betaald'))) : [h('p', {}, o.iban ? $t('Schrijf het bedrag over. Neem de mededeling precies over, dan herkent de club je betaling.') : $t('Het bestuur laat weten hoe je betaalt. Vermeld dan deze mededeling.')),
			...[o.iban && [$t('Rekeningnummer'), o.iban], [$t('Mededeling'), o.reference]].filter(Boolean).map(([a, b]) => h('div', { class: 'row or-pay' }, h('div', { class: 'text' }, h('span', {}, a), h('strong', {}, b)), copy(b)))])
	return { form, receipt, euro, day, key }
}
