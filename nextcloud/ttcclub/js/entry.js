/* The form of the federation for a new member: the club puts in the pdf of each season and says once what goes in every field. See Entry.php.
   It is filled in here, in the browser, with pdf-lib (js/vendor). */
window.ttcEntry = (k) => {
	'use strict'
	const { h, api, btn, ask, say, today, go, card, pad, picture } = k
	// What can go in a field. The third: an example, to try the form.
	const TEXT = [['last_name', 'Naam', 'Peeters'], ['first_name', 'Voornaam', 'Lotte'], ['full_name', 'Voornaam en naam', ''], ['birth_date', 'Geboortedatum', '2015-04-12'], ['sex', 'Geslacht', 'f'], ['street', 'Straat', 'Stationsstraat'], ['house_number', 'Huisnummer', '12'], ['box', 'Bus', '3'], ['address', 'Straat, nummer en bus', ''], ['postcode', 'Postcode', '3800'], ['city', 'Gemeente', 'Sint-Truiden'],
		['nationality', 'Nationaliteit', 'Belg'], ['be_since', 'In België sinds', ''], ['phone', 'Telefoon', '011 00 00 00'], ['mobile', 'Gsm', '0470 00 00 00'], ['email', 'E-mailadres', 'lotte@voorbeeld.be'], ['parent_name', 'Naam van de ouder of voogd', 'An Peeters'], ['parent_email', 'E-mailadres van de ouder', 'an@voorbeeld.be'], ['parent2_email', 'E-mailadres van de tweede ouder', 'jan@voorbeeld.be'],
		['other_federation', 'Ander verbond', ''], ['other_ranking', 'Klassement in een ander verbond', ''], ['g_sport', 'G-sporter (ja of nee)', false], ['kind', 'Statuut', 'competition'], ['club', 'Naam van de club'], ['number', 'Clubnummer'], ['season', 'Seizoen'], ['chair', 'Naam van de voorzitter'], ['secretary', 'Naam van de secretaris'], ['today', 'Datum van vandaag']]
	const KIND = [['competition', 'Competitief lid'], ['recreational', 'Recreatief lid'], ['reserve', 'Recreant-reserve'], ['leisure', 'Vrijetijdscompetitie']], SEX = [['m', 'Man'], ['f', 'Vrouw'], ['x', 'X']]
	// The categories of the federation: how old someone becomes in the year in which the season begins.
	const AGES = [['benjamin', 'Benjamin', 0, 8], ['preminiem', 'Preminiem', 9, 10], ['miniem', 'Miniem', 11, 12], ['cadet', 'Cadet', 13, 14], ['junior', 'Junior', 15, 17], ['u19', '-19', 18, 19], ['senior', 'Senior', 20, 39], ['veteraan', 'Veteraan', 40, 200]]
	const TICKS = [...AGES.map(([id, t]) => ['age:' + id, `Leeftijd: ${t}`]), ...KIND.map(([id, t]) => ['kind:' + id, `Statuut: ${t}`]), ...SEX.map(([id, t]) => ['sex:' + id, `Geslacht: ${t}`]), ['minor', 'Is minderjarig'], ['g_sport', 'Is G-sporter'], ['foreign', 'Heeft een andere nationaliteit']]
	const SIGNS = [['sign:self', 'Handtekening van het lid'], ['sign:parent', 'Handtekening van de ouder of voogd'], ['sign:chair', 'Handtekening van de voorzitter'], ['sign:secretary', 'Handtekening van de secretaris']]
	const year = (season) => Number((/\d{4}/.exec(season) || [today().slice(0, 4)])[0])
	const ageOf = (d, season) => { const n = d.birth_date ? year(season) - Number(d.birth_date.slice(0, 4)) : null; return n === null ? null : AGES.find((a) => n <= a[3]) }
	const minor = (d) => !!d.birth_date && d.birth_date > `${Number(today().slice(0, 4)) - 18}${today().slice(4)}`

	let lib = null
	const pdfLib = () => lib ||= new Promise((ok, no) => {
		const s = h('script', { src: `${OC.filePath('ttcclub', 'js/vendor', 'pdf-lib.min.js')}`, nonce: document.querySelector('script[nonce]')?.nonce })
		s.addEventListener('load', () => ok(window.PDFLib)); s.addEventListener('error', () => { lib = null; no(new Error('Het gereedschap voor pdf laadt niet. Probeer opnieuw.')) })
		document.head.append(s)
	})
	const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
	const open = async (raw) => { const L = await pdfLib(); try { return [L, await L.PDFDocument.load(raw)] } catch { throw new Error('Dit pdf kan niet gelezen worden. Staat er een wachtwoord op?') } }
	/** The fields to fill in, as they stand on the paper: from top to bottom, from left to right. */
	const fieldsOf = (L, doc) => {
		const at = new Map()
		doc.getPages().forEach((p, n) => { const a = p.node.Annots(); for (let i = 0; a && i < a.size(); i++) at.set(String(a.get(i)), n) })
		const out = []
		for (const f of doc.getForm().getFields()) {
			const type = f instanceof L.PDFTextField ? 'text' : f instanceof L.PDFCheckBox ? 'tick' : f instanceof L.PDFDropdown ? 'text' : f instanceof L.PDFSignature ? 'sign' : null
			if (!type) continue
			const w = f.acroField.getWidgets()[0], r = w?.getRectangle()
			if (!r) continue
			if (r.width < 0 || r.height < 0) w.setRectangle({ x: Math.min(r.x, r.x + r.width), y: Math.min(r.y, r.y + r.height), width: Math.abs(r.width), height: Math.abs(r.height) }) // drawn from the other corner
			const ref = doc.context.getObjectRef(w.dict)
			out.push({ name: f.getName(), type, f, page: at.get(String(ref)) ?? 0, x: Math.min(r.x, r.x + r.width), y: Math.max(r.y, r.y + r.height), w: Math.abs(r.width), h: Math.abs(r.height) })
		}
		// What stands on about the same height is one line.
		out.sort((a, b) => a.page - b.page || b.y - a.y)
		let line = null
		for (const x of out) { if (!line || line.page !== x.page || line.y - x.y > 5) line = { page: x.page, y: x.y }; x.line = line.y }
		return out.sort((a, b) => a.page - b.page || b.line - a.line || a.x - b.x)
	}
	/** A first guess, from the names in the document and where they stand. What was chosen before for the same name goes first. */
	const guess = (list, old) => {
		const map = {}, plain = (n) => n.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, ''), used = new Set()
		const RULES = [[/^clubnaam|^naamclub/, 'club'], [/^clubn(r|ummer)/, 'number'], [/klassement/, 'other_ranking'], [/^bond$|verbond$/, 'other_federation'], [/^voornaam/, 'first_name'], [/^naam$|^familienaam|^achternaam/, 'last_name'], [/^straat|^adres/, 'street'], [/^(nr|nummer|huisn)/, 'house_number'], [/^bus/, 'box'], [/^postc/, 'postcode'], [/^(gemeente|woonplaats|stad)/, 'city'],
			[/verblijf|sindswanneer/, 'be_since'], [/^nationaliteit/, 'nationality'], [/^geboorte/, 'birth_date'], [/^geslacht/, 'sex'], [/^(gsm|mobiel)/, 'mobile'], [/^tel/, 'phone'], [/^email(ouder|voogd)/, 'parent_email'], [/^email|^mail/, 'email'], [/^gsport/, 'g_sport'], [/^seizoen/, 'season'], [/voorzitter/, 'chair'], [/secretaris/, 'secretary'], [/(ouder|voogd|gezinshoofd)/, 'parent_name']]
		const text = list.filter((x) => x.type === 'text'), half = (x) => x.y < 300
		for (const x of text) {
			const n = plain(x.name)
			let to = RULES.find(([r]) => r.test(n))?.[1] || ''
			if (/^(datum|date)/.test(n)) to = half(x) ? 'today' : 'birth_date'
			if (/^naam/.test(n) && half(x)) to = x.x < 250 ? 'parent_name' : used.has('chair') ? 'secretary' : 'chair'
			if (to === 'parent_email' && used.has(to)) to = 'parent2_email'
			if (to && used.has(to)) to = ''
			if (!to && !used.has('other_federation') && text.some((y) => y !== x && map[y.name] === 'other_ranking' && y.line === x.line)) to = 'other_federation'
			map[x.name] = to; if (to) used.add(to)
		}
		for (const x of list.filter((y) => y.type === 'sign')) { const n = plain(x.name), to = 'sign:' + (/voorzitter/.test(n) ? 'chair' : /secretaris/.test(n) ? 'secretary' : /ouder|voogd|gezin/.test(n) ? 'parent' : 'self'); map[x.name] = used.has(to) ? '' : to; used.add(to) }
		// The boxes of the federation: eight categories in two columns, then the four kinds of member.
		const ticks = list.filter((x) => x.type === 'tick').sort((a, b) => b.y - a.y)
		for (const x of ticks) map[x.name] = ''
		if (ticks.length === 12) {
			const top = ticks.slice(0, 8), low = ticks.slice(8), mid = (Math.min(...top.map((x) => x.x)) + Math.max(...top.map((x) => x.x))) / 2, order = [...top.filter((x) => x.x < mid), ...top.filter((x) => x.x >= mid)]
			if (order.filter((x) => x.x < mid).length === 4) order.forEach((x, n) => { map[x.name] = 'age:' + AGES[n][0] })
			low.forEach((x, n) => { map[x.name] = 'kind:' + KIND[n][0] })
		}
		for (const x of list) if (old && Object.hasOwn(old, x.name)) map[x.name] = old[x.name]
		return map
	}
	const LETTERS = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T' }
	/** The letters that a standard font in a pdf has; ş becomes s. */
	const latin = (t) => [...t].map((c) => LETTERS[c] || (/[\x20-\x7e\u00a0-\u00ff€–—‘’“”ŠšŽžŒœŸ]/.test(c) ? c : c.normalize('NFD').replace(/[^\x20-\x7e]/g, '') || '?')).join('')
	const dmy = (d) => d ? d.split('-').reverse().join('/') : ''
	const values = (d, set) => {
		const young = minor(d), v = { ...d, ...Object.fromEntries(['season', 'club', 'number', 'chair', 'secretary'].map((n) => [n, set[n]])), today: dmy(today()), birth_date: dmy(d.birth_date), sex: { m: 'Man', f: 'Vrouw', x: 'X' }[d.sex] || '', g_sport: d.g_sport ? 'Ja' : 'Nee', kind: KIND.find((x) => x[0] === d.kind)?.[1] || '', full_name: [d.first_name, d.last_name].filter(Boolean).join(' '), address: [d.street, d.house_number, d.box && `bus ${d.box}`].filter(Boolean).join(' ') }
		if (!young) v.parent_name = v.parent_email = v.parent2_email = ''
		return v
	}
	const ticked = (what, d, set) => what === 'minor' ? minor(d) : what === 'g_sport' ? !!d.g_sport : what === 'foreign' ? !!d.nationality && !/^bel/i.test(d.nationality) : what.startsWith('age:') ? ageOf(d, set.season)?.[0] === what.slice(4) : d[what.split(':')[0]] === what.split(':')[1]
	/** signs: self, parent, chair, secretary: a picture (base64). The field to sign digitally stays in the document. */
	const fill = async (raw, set, d, signs = {}) => {
		const [L, doc] = await open(raw), v = values(d, set), missed = []
		for (const x of fieldsOf(L, doc)) {
			const what = set.map[x.name]
			if (!what) continue
			if (x.type === 'sign') {
				const pic = signs[what.slice(5)]
				if (!pic || (what === 'sign:parent' && !minor(d))) continue
				const img = await doc.embedJpg(bytes(pic)), by = Math.min((x.w - 6) / img.width, (x.h - 6) / img.height)
				doc.getPages()[x.page].drawImage(img, { x: x.x + 3, y: x.y - x.h + 3, width: img.width * by, height: img.height * by, blendMode: L.BlendMode.Multiply })
				continue
			}
			if (x.type === 'tick') { if (ticked(what, d, set)) { x.f.check(); x.f.defaultUpdateAppearances(); doc.getPages()[x.page].drawRectangle({ x: x.x, y: x.y - x.h, width: x.w, height: x.h, borderWidth: 1, borderColor: L.rgb(0, 0, 0) }) } else x.f.uncheck(); continue }
			let t = what[0] === '=' ? what.slice(1) : String(v[what] ?? '')
			if (!/email$/.test(what)) t = t.toUpperCase()
			t = latin(t)
			try {
				if (x.f instanceof L.PDFDropdown) { const o = x.f.getOptions().find((y) => y.toUpperCase() === t); if (o) x.f.select(o); continue }
				const max = x.f.getMaxLength()
				x.f.setText(max === undefined ? t : t.slice(0, max))
				const font = doc.getForm().getDefaultFont(); let size = Math.min(11, Math.max(6, x.h - 4)) // the longest addresses in smaller letters
				while (size > 5 && font.widthOfTextAtSize(t, size) > x.w - 5) size -= 0.5
				x.f.setFontSize(size)
			} catch { missed.push(x.name) }
		}
		return [await doc.save(), missed]
	}
	/** Every field with its number, to see which is which. */
	const proof = async (raw) => {
		const [L, doc] = await open(raw), font = await doc.embedFont(L.StandardFonts.HelveticaBold), list = fieldsOf(L, doc)
		doc.getForm().flatten()
		list.forEach((x, n) => { const p = doc.getPages()[x.page]; p.drawRectangle({ x: x.x, y: x.y - x.h, width: x.w, height: x.h, color: L.rgb(1, 0.88, 0.1), opacity: 0.55 }); p.drawText(String(n + 1), { x: x.x + 2, y: x.y - x.h / 2 - 3.5, size: 10, font, color: L.rgb(0.75, 0, 0) }) })
		return doc.save()
	}
	const file = (data, name) => { const a = h('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/pdf' })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000) }

	/** The page where the club puts in the document of the season. */
	const settings = () => {
		const box = h('div', {}, h('p', { class: 'ttc-muted' }, 'Laden…'))
		const draw = async (set) => {
			const i = (n, label, more) => { const el = h('input', { maxlength: 120, value: set[n], ...more }); return [n, el, h('label', {}, label, el)] }
			const f = [i('season', 'Seizoen', { placeholder: '2026-2027' }), i('club', 'Naam van de club'), i('number', 'Clubnummer'), i('chair', 'Naam van de voorzitter'), i('secretary', 'Naam van de secretaris')], texts = () => Object.fromEntries(f.map(([n, el]) => [n, el.value.trim()]))
			const pick = h('input', { type: 'file', accept: 'application/pdf,.pdf', 'aria-label': 'Formulier in pdf' })
			const upload = async () => {
				const x = pick.files[0]
				if (!x) throw new Error('Kies eerst het pdf van de federatie.')
				if (x.size > 5e6) throw new Error('Dit bestand is te groot. Neem hoogstens 5 MB.')
				const raw = new Uint8Array(await x.arrayBuffer()), [L, doc] = await open(raw), list = fieldsOf(L, doc)
				if (!list.length) throw new Error('In dit pdf staan geen vakken om in te vullen. Vraag de federatie naar de invulbare versie.')
				let b = ''; for (let n = 0; n < raw.length; n += 32768) b += String.fromCharCode(...raw.subarray(n, n + 32768))
				const now = Number(today().slice(0, 4)) - (today().slice(5) < '04-01' ? 1 : 0), s = /(20\d\d)\s*-\s*(20\d\d)/.exec(x.name)
				await draw(await api('POST', 'entry', { values: { ...texts(), season: s ? `${s[1]}-${s[2]}` : `${now}-${now + 1}`, pdf: btoa(b), name: x.name, map: guess(list, set.name ? set.map : null) } }))
				say('Opgeladen. Kijk hieronder na wat in elk vak komt.')
			}
			const parts = [card(set.name ? 'Nieuw formulier opladen' : 'Formulier opladen', null, set.name ? h('p', {}, 'Nu in gebruik: ', h('strong', {}, set.name), '. Een nieuw formulier komt in de plaats. Vakken met dezelfde naam houden hun keuze.') : h('p', {}, 'Kies het invulbare pdf van de federatie, bijvoorbeeld “Formulier eerste aansluiting”.'), h('div', { class: 'ttc-row', style: 'margin-top:12px' }, pick, btn('Opladen', upload, set.name ? '' : 'primary'))),
				card('Gegevens van de club', null, h('div', { class: 'ttc-grid' }, f.map((x) => x[2])), h('div', { class: 'ttc-row', style: 'margin-top:12px' }, btn('Bewaren', async () => { await api('POST', 'entry', { values: texts() }); Object.assign(set, texts()); say('Bewaard.') })))]
			const role = (k, who) => {
				const pick = h('select', { 'aria-label': who }, h('option', { value: '' }, 'Niemand'), set.signers.map(([id, name, ready]) => h('option', { value: id }, `${name}${ready ? ' (heeft getekend)' : ''}`)))
				pick.value = set[k + '_id']
				pick.addEventListener('change', async () => { const x = set.signers.find((y) => y[0] === pick.value); try { await draw(await api('POST', 'entry', { values: { ...texts(), [k + '_id']: pick.value, ...(x ? { [k]: x[1] } : {}) } })); say(x && !x[2] ? `${x[1]} krijgt een melding om de handtekening te zetten.` : 'Bewaard.') } catch (e) { say(e.message, true) } })
				const now = set.signers.find((y) => y[0] === set[k + '_id'])
				return h('label', {}, who, pick, now && h('span', { class: 'ttc-tag ' + (now[2] ? 'ok' : 'wait'), style: 'align-self:flex-start' }, now[2] ? 'Handtekening is er' : 'Moet nog tekenen'))
			}
			parts.push(card('Wie tekent voor de club?', null, h('div', { class: 'ttc-grid' }, role('chair', 'Voorzitter'), role('secretary', 'Secretaris')), h('p', { class: 'ttc-muted ttc-small', style: 'margin-top:10px' }, 'Ieder zet zelf één keer een handtekening bij “Mijn handtekening” in het menu van Club. Niemand anders kan ze wijzigen. Bij elk formulier kies je of ze erop komen.')))
			if (set.name) {
				const raw = bytes((await api('GET', 'entry/pdf')).pdf), [L, doc] = await open(raw), list = fieldsOf(L, doc), chosen = new Map()
				const line = (x, n) => {
					const now = set.map[x.name] || '', fixed = now[0] === '=', s = h('select', { 'aria-label': `Vak ${n + 1}, ${x.name}` }, h('option', { value: '' }, 'Leeg laten'), ({ tick: TICKS, sign: SIGNS, text: TEXT })[x.type].map(([v, t]) => h('option', { value: v }, x.type === 'tick' ? `Aankruisen bij ${t[0].toLowerCase()}${t.slice(1)}` : t)), x.type === 'text' && h('option', { value: '=' }, 'Vaste tekst…')), t = h('input', { maxlength: 190, value: fixed ? now.slice(1) : '', hidden: !fixed, 'aria-label': `Vaste tekst in vak ${n + 1}` })
					s.value = fixed ? '=' : now; s.addEventListener('change', () => { t.hidden = s.value !== '=' })
					chosen.set(x.name, () => s.value === '=' ? '=' + t.value.trim() : s.value)
					return h('tr', {}, h('td', { class: 'num' }, h('strong', {}, String(n + 1))), h('td', {}, x.name, h('span', { class: 'ttc-under ttc-muted ttc-small' }, { tick: 'Vakje om aan te kruisen', sign: 'Handtekening', text: 'Tekst' }[x.type])), h('td', {}, s, t))
				}
				const map = () => Object.fromEntries([...chosen].map(([n, get]) => [n, get()])), example = Object.fromEntries(TEXT.filter((x) => x[2] !== undefined).map(([n, , e]) => [n, e]))
				parts.push(card(`Wat komt in welk vak? (${list.length})`, h('div', { class: 'ttc-row' }, btn('Formulier met nummers', async () => file(await proof(raw), 'formulier-met-nummers.pdf')), btn('Voorbeeld bekijken', async () => { const [out] = await fill(raw, { ...set, ...texts(), map: map() }, example); file(out, 'voorbeeld.pdf') }), btn('Bewaren', async () => { await draw(await api('POST', 'entry', { values: { ...texts(), map: map() } })); say('Bewaard.') }, 'primary')),
					h('p', { class: 'ttc-muted', style: 'margin-bottom:10px' }, 'Club stelt zelf al iets voor. Open “Formulier met nummers” om te zien welk vak welk nummer heeft. Met “Voorbeeld bekijken” zie je het resultaat met verzonnen gegevens. In het voorbeeld blijven de handtekeningen leeg.'),
					h('div', { class: 'ttc-scroll' }, h('table', { class: 'en-map' }, h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Nr.'), h('th', {}, 'Naam in het pdf'), h('th', {}, 'Wat komt erin?'))), h('tbody', {}, list.map(line))))))
				parts.reverse()
			}
			box.replaceChildren(...parts)
		}
		api('GET', 'entry').then(draw).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		return [h('p', { class: 'ttc-back' }, h('a', { href: '#player' }, '← Leden')), h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, 'Aansluitingsformulier'), h('p', { class: 'ttc-muted' }, 'Het formulier van de federatie voor nieuwe leden, automatisch ingevuld'))), box]
	}

	/** Asks what is still missing and gives the filled in form. d: what is known; save(changes): keeps what was added, when there is a place for it. signs(): what was signed already. */
	const make = async (d, save, signs) => {
		const [set, had] = await Promise.all([api('GET', 'entry'), signs ? signs() : {}])
		if (!set.name) return ask('Aansluitingsformulier', h('p', {}, 'Laad eerst het formulier van de federatie op. Dat doe je één keer per seizoen.'), [['Formulier opladen', async () => { setTimeout(() => go('player/formulier')) }, 'primary']])
		const used = new Set(Object.values(set.map).flatMap((w) => w === 'full_name' ? ['first_name', 'last_name'] : w === 'address' ? ['street', 'house_number', 'box'] : w.startsWith('age:') || w === 'minor' ? ['birth_date'] : w === 'foreign' ? ['nationality'] : [w.split(':')[0]])), young = minor(d), inputs = {}
		const field = ([n, label]) => {
			const list = n === 'sex' ? SEX : n === 'kind' ? KIND : null
			const el = n === 'g_sport' ? h('input', { type: 'checkbox', checked: !!d[n] }) : list ? h('select', {}, h('option', { value: '' }, '–'), list.map(([v, t]) => h('option', { value: v }, t))) : h('input', { type: n === 'birth_date' ? 'date' : 'text', maxlength: 200, value: d[n] || '' })
			if (list) el.value = d[n] || ''
			inputs[n] = el
			return h('label', { class: n === 'g_sport' ? 'inline' : null }, n === 'g_sport' ? [el, 'G-sporter'] : [label, el])
		}
		const own = TEXT.filter((x) => x[2] !== undefined && !['full_name', 'address'].includes(x[0]) && used.has(x[0]) && (young || !x[0].startsWith('parent')))
		const NEED = own.filter(([n]) => !['box', 'be_since', 'other_federation', 'other_ranking', 'g_sport', 'phone', 'mobile', 'parent2_email'].includes(n) && !d[n]).map((x) => x[1].toLowerCase())
		const ready = (k) => !!set.signers.find((y) => y[0] === set[k + '_id'])?.[2]
		const here = { self: !had.self && used.has('sign') && pad(), parent: young && !had.parent && used.has('sign') && pad() }, club = (ready('chair') || ready('secretary')) && h('input', { type: 'checkbox', checked: true })
		const signBox = used.has('sign') && [had.self && h('p', { class: 'ttc-note' }, `${d.first_name}${had.parent ? ' en de ouder hebben' : ' heeft'} al getekend.`), (here.self || here.parent) && h('details', {}, h('summary', {}, 'Nu tekenen op dit toestel (mag ook op papier)'), here.self && [h('h4', {}, 'Lid'), here.self.el, btn('Opnieuw', async () => here.self.wipe())], here.parent && [h('h4', {}, 'Ouder of voogd'), here.parent.el, btn('Opnieuw', async () => here.parent.wipe())]), club && h('label', { class: 'inline' }, club, `Met de handtekening van de ${[ready('chair') && 'voorzitter', ready('secretary') && 'secretaris'].filter(Boolean).join(' en de ')}`)]
		const old = set.season && today() > `${year(set.season) + 1}-06-30`
		ask(`Aansluitingsformulier van ${d.first_name}`, [old && h('p', { class: 'ttc-note bad' }, `Dit is nog het formulier van seizoen ${set.season}. Laad eerst het nieuwe op bij Leden, Meer, “Aansluitingsformulier”.`), h('p', {}, NEED.length ? `Nog niet bekend: ${NEED.join(', ')}. Vul aan wat je weet.` : 'Alles is bekend. Kijk het nog even na.'), h('div', { class: 'ttc-grid' }, own.map(field)), signBox, h('p', { class: 'ttc-muted ttc-small' }, 'Handtekeningen die nog ontbreken, zet je op papier of digitaal in het pdf, bijvoorbeeld met eID in Adobe Reader.')], [['Formulier maken', async () => {
			const now = { ...d, ...Object.fromEntries(Object.entries(inputs).map(([n, el]) => [n, el.type === 'checkbox' ? el.checked : el.value.trim()])) }, age = ageOf(now, set.season)
			if (now.kind && ['recreational', 'reserve'].includes(now.kind) && age && AGES.indexOf(age) < 4) throw new Error(`Een ${age[1].toLowerCase()} kan volgens de federatie geen ${KIND.find((x) => x[0] === now.kind)[1].toLowerCase()} zijn. Kies een ander statuut.`)
			const all = await api('GET', 'entry/pdf'), [out, missed] = await fill(bytes(all.pdf), set, now, { self: had.self || (here.self && here.self.get()), parent: had.parent || (here.parent && here.parent.get()), ...(club && club.checked ? { chair: all.chair, secretary: all.secretary } : {}) })
			const changed = Object.fromEntries(Object.keys(inputs).filter((n) => (now[n] || '') !== (d[n] || '')).map((n) => [n, now[n]]))
			file(out, `aansluiting-${latin(`${now.last_name}-${now.first_name}`).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`)
			if (save && Object.keys(changed).length) await save(changed)
			say(missed.length ? `Gemaakt, maar dit vak lukte niet: ${missed.join(', ')}.` : 'Het formulier is gedownload.', missed.length > 0)
		}, 'primary']])
	}
	/** What a card of a member has, as the form wants it. */
	const fromMember = (r, c, parents) => {
		const a = /^(.*?)[\s,]+(\d+\s?[a-z]?)(?:[\s,]*(?:bus|b|\/)\s*(\S+))?$/i.exec((c.address || '').trim()), p = parents[0]?.data
		return { ...r.data, kind: r.data.membership || r.data.member_status || '', sex: c.sex, street: a ? a[1] : c.address || '', house_number: a?.[2] || '', box: a?.[3] || '', postcode: c.postcode, city: c.city, mobile: c.mobile, phone: c.phone, email: c.email || p?.email || '', nationality: '', parent_name: p ? `${p.first_name} ${p.last_name}` : '', parent_email: p?.email || '', parent2_email: parents[1]?.data.email || c.email2 || '' }
	}
	const fromApplicant = (r) => { const d = r.data, mob = /^(\+32|0032|0)\s*\(?0?\)?\s*4\d/.test(d.phone || ''); return { ...d, mobile: mob ? d.phone : '', phone: mob ? '' : d.phone, parent_name: [d.parent_first, d.parent_last].filter(Boolean).join(' '), parent_email: d.email } }
	/** Everyone's own signature. */
	const own = () => {
		const box = h('div', {}, h('p', { class: 'ttc-muted' }, 'Laden…'))
		const draw = ({ sign }) => {
			const p = pad(), f = h('input', { type: 'file', accept: 'image/*', 'aria-label': 'Afbeelding van je handtekening' }), put = async (v, text) => { draw(await api('POST', 'mysign', { sign: v })); say(text) }
			box.replaceChildren(sign ? card('Je handtekening nu', btn('Weghalen', async () => put('', 'Weggehaald.')), h('img', { src: 'data:image/jpeg;base64,' + sign, alt: 'Je handtekening', class: 'mo-pad', style: 'max-width:420px;cursor:default;object-fit:contain' })) : '',
				card(sign ? 'Een nieuwe zetten' : 'Zet hier je handtekening', null, h('p', { style: 'margin-bottom:10px' }, 'Teken met je vinger op je gsm of met de muis. Dat hoeft maar één keer.'), h('div', { style: 'max-width:600px' }, p.el), h('div', { class: 'ttc-row', style: 'margin-top:10px' }, btn('Opnieuw', async () => p.wipe()), btn('Bewaren', async () => { const v = p.get(); if (!v) throw new Error('Teken eerst in het vak.'); await put(v, 'Je handtekening is bewaard.') }, 'primary')),
					h('div', { style: 'margin-top:14px' }, h('label', {}, 'Of kies een foto of scan', f), h('div', { style: 'margin-top:8px' }, btn('Deze afbeelding gebruiken', async () => { if (!f.files[0]) throw new Error('Kies eerst een afbeelding.'); await put(await picture(f.files[0]), 'Je handtekening is bewaard.') })))),
				h('p', { class: 'ttc-muted ttc-small' }, 'Door ze te bewaren, laat je toe dat het bestuur ze zet op aansluitingsformulieren van nieuwe leden, als je gekozen bent als voorzitter of secretaris. Alleen jij kunt ze wijzigen of weghalen.'))
		}
		api('GET', 'mysign').then(draw).catch((e) => box.replaceChildren(h('p', { class: 'ttc-note bad' }, e.message)))
		return [h('div', { class: 'ttc-row ttc-between ttc-head' }, h('div', {}, h('h2', {}, 'Mijn handtekening'), h('p', { class: 'ttc-muted' }, 'Voor formulieren die je voor de club tekent'))), box]
	}
	return { own, settings, make, fromMember, fromApplicant }
}
