/* Reads CODA, the statement file of Belgian banks (also in a zip), and proposes a booking for every line of it. No page, no server: only text in, data out. */
((root) => {
	'use strict'
	const MAX = 30000000

	// --- files ---
	/** The files in a zip, by name. Only what a statement needs: stored or deflated, no password. */
	const unzip = async (buf) => {
		const d = new DataView(buf), bytes = new Uint8Array(buf), wrong = () => new Error($t('Dit zip-bestand is niet te lezen.'))
		let end = buf.byteLength - 22
		while (end >= 0 && d.getUint32(end, true) !== 0x06054b50) end--
		if (end < 0) throw wrong()
		const count = d.getUint16(end + 10, true), out = []
		let at = d.getUint32(end + 16, true), sum = 0
		if (count > 3000) throw new Error($t('Er zitten te veel bestanden in deze zip.'))
		for (let i = 0; i < count; i++) {
			if (at + 46 > buf.byteLength || d.getUint32(at, true) !== 0x02014b50) throw wrong()
			const flags = d.getUint16(at + 8, true), how = d.getUint16(at + 10, true), size = d.getUint32(at + 20, true), full = d.getUint32(at + 24, true)
			const nameLen = d.getUint16(at + 28, true), from = d.getUint32(at + 42, true), name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen))
			at += 46 + nameLen + d.getUint16(at + 30, true) + d.getUint16(at + 32, true)
			if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue
			if (flags & 1) throw new Error($t('Deze zip heeft een wachtwoord. Pak ze eerst uit.'))
			sum += full
			if (sum > MAX) throw new Error($t('De bestanden in deze zip zijn samen te groot.'))
			if (from + 30 > buf.byteLength || (how !== 0 && how !== 8)) throw wrong()
			const start = from + 30 + d.getUint16(from + 26, true) + d.getUint16(from + 28, true), part = bytes.slice(start, start + size)
			let data = part
			if (how === 8) {
				// Counted while it unpacks: what the zip says about its own size need not be true.
				const chunks = [], reader = new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
				let n = 0
				try {
					for (let r = await reader.read(); !r.done; r = await reader.read()) { n += r.value.length; if (n > full) throw wrong(); chunks.push(r.value) }
				} catch { throw wrong() }
				data = new Uint8Array(await new Blob(chunks).arrayBuffer())
			}
			out.push({ name, data })
		}
		return out
	}

	// --- the format: lines of 128 characters, the first character says what kind ---
	const day = (t) => /^\d{6}$/.test(t) && t !== '000000' ? `20${t.slice(4)}-${t.slice(2, 4)}-${t.slice(0, 2)}` : null
	const amount = (sign, t) => { if (!/^\d{15}$/.test(t)) throw new Error('bedrag'); return (sign === '1' ? -1 : 1) * Math.round(Number(t) / 10) } // in thousandths
	const tidy = (t) => t.replace(/\s+/g, ' ').trim()
	const plus = (d) => `+++${d.slice(0, 3)}/${d.slice(3, 7)}/${d.slice(7, 12)}+++`
	const number = (t) => (t.match(/^\s*([A-Z]{2}\d{2}[A-Z0-9]{8,30}|\d{12})/) || [])[1] || ''

	/** What the bank says with a line: free text, or one of its fixed forms. */
	const message = (m) => {
		const raw = m.raw
		if (!m.fixed) {
			const s = raw.match(/\+{3}(\d{3})\/(\d{4})\/(\d{5})\+{3}/)
			return { text: tidy(raw), digits: s ? s[1] + s[2] + s[3] : null }
		}
		const kind = raw.slice(0, 3)
		if (kind === '101' || kind === '102') { const d = raw.slice(3, 15); return { text: plus(d), digits: d } }
		if (kind === '113') return { text: tidy(raw.slice(42, 69)), shop: tidy(raw.slice(42, 58)), card: true } // paid with the card: where
		if (kind === '127') return { text: tidy(raw.slice(82, 144)), direct: true } // direct debit: what the creditor wrote
		return { text: tidy(raw.slice(3)) }
	}

	/** One file: the statements in it, each with its account, what was on it before and after, and its lines. */
	const parse = (text, file = '') => {
		const out = []
		let s = null, m = null
		text.split(/\r?\n/).forEach((line, i) => {
			if (!line.trim()) return
			const l = line.padEnd(128), a = l[0], b = l.slice(0, 2)
			try {
				if (a === '0') s = m = null
				else if (a === '1') {
					s = { file, account: number(l.slice(5, 42)), number: l.slice(2, 5), from: day(l.slice(58, 64)), start: amount(l[42], l.slice(43, 58)), until: null, end: null, lines: [] }
					if (!s.account) throw new Error('rekening')
					m = null
					out.push(s)
				} else if (!s) throw new Error('begin')
				else if (b === '21') {
					m = { ref: l.slice(10, 31).trim(), detail: l.slice(6, 10), amount: amount(l[31], l.slice(32, 47)), family: l.slice(53, 61), fixed: l[61] === '1', raw: l.slice(62, 115), date: day(l.slice(115, 121)) || day(l.slice(47, 53)), name: '', iban: '', more: '' }
					if (!m.date) throw new Error('datum')
					s.lines.push(m)
				} else if (b === '22' && m) m.raw += l.slice(10, 63)
				else if (b === '23' && m) { m.iban = number(l.slice(10, 47)); m.name = tidy(l.slice(47, 82)); m.raw += l.slice(82, 125) }
				else if (b === '31' && m) m.more = l[39] === '1' ? l.slice(40, 113) : m.more
				else if (a === '8') { s.end = amount(l[41], l.slice(42, 57)); s.until = day(l.slice(57, 63)) }
			} catch { throw new Error($t`Regel ${i + 1} van ${file || $t('dit bestand')} is geen geldige CODA. Er is niets ingelezen.`) }
		})
		if (!out.length) throw new Error($t`${file || $t('Dit bestand')} is geen CODA-bestand.`)
		for (const x of out) {
			if (x.end === null) throw new Error($t`${file || $t('Dit bestand')} is niet volledig: het eindsaldo ontbreekt.`)
			x.lines = x.lines.filter((y) => y.detail === '0000') // the parts of a sum come after the sum itself
			if (x.start + x.lines.reduce((t, y) => t + y.amount, 0) !== x.end) throw new Error($t`In ${file || $t('dit bestand')} kloppen de bedragen niet met het saldo. Er is niets ingelezen.`)
		}
		return out
	}

	/** Statements of one account in order, each once, with the places where one is missing. */
	const line = (statements) => {
		const by = new Map()
		for (const s of statements) {
			const id = [s.account, s.number, s.from, s.until, s.start, s.end, s.lines.length].join('|') // the same one twice: in two files, or twice in one
			if (!by.has(id)) by.set(id, s)
		}
		const accounts = new Map()
		for (const s of [...by.values()].sort((a, b) => a.until.localeCompare(b.until) || String(a.from || '').localeCompare(String(b.from || '')) || a.number.localeCompare(b.number))) {
			const x = accounts.get(s.account) || { iban: s.account, start: s.start, end: s.start, from: null, until: null, lines: [], gaps: [] }
			if (x.until && x.end !== s.start) x.gaps.push({ after: x.until, before: s.until, was: x.end, is: s.start })
			const seen = new Map()
			for (const m of s.lines) {
				const t = message(m), key = `${m.ref}|${m.date}|${m.amount}`, n = (seen.get(key) || 0) + 1
				seen.set(key, n)
				x.lines.push({ ref: (key + (n > 1 ? `|${n}` : '')).slice(0, 80), date: m.date, amount: m.amount, iban: m.iban, name: (m.name || tidy(m.more.slice(0, 70)) || t.shop || '').slice(0, 200), message: t.card && !m.name ? '' : (t.text === m.name ? '' : t.text).slice(0, 300), digits: t.digits || null, costs: m.amount < 0 && /^\d(30|35|80)/.test(m.family) })
			}
			x.end = s.end; x.until = s.until; x.from ||= x.lines[0]?.date || s.until
			accounts.set(s.account, x)
		}
		return [...accounts.values()]
	}

	/** Files as chosen: CODA, or zips with CODA in them. */
	const read = async (files) => {
		const statements = []
		const one = (name, data) => {
			const text = new TextDecoder('windows-1252').decode(data)
			statements.push(...parse(text, name.split('/').pop()))
		}
		for (const f of files) {
			if (f.size > MAX) throw new Error($t`${f.name} is te groot.`)
			const buf = await f.arrayBuffer(), head = new Uint8Array(buf.slice(0, 2))
			if (head[0] === 0x50 && head[1] === 0x4b) {
				const inside = (await unzip(buf)).filter((x) => /\.(cod|coda|txt|bc2)$/i.test(x.name))
				if (!inside.length) throw new Error($t`In ${f.name} zit geen CODA-bestand.`)
				for (const x of inside) one(x.name, x.data)
			} else one(f.name, buf)
		}
		return line(statements)
	}

	// --- what a line probably is ---
	const STOP = new Set('ttc ttcst tafeltennisclub tafeltennis tafeltenniscenter sint truiden van den der het een voor met aan bij uit naar via the and betaling betaald factuur fact overschrijving maand seizoen vzw nvsegregated account none bulkrecon client bvba op pq gorsem datum nummer'.split(' '))
	const plain = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
	const words = (t) => [...new Set(plain(t).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !/\d/.test(w) && !STOP.has(w)))]
	const keyOf = (l) => l.costs ? $t('kosten van de bank') : plain(l.name).split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ')
	const months = (a, b) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 2629800000)

	/** Learns from what is booked: samples = [{ name, message, amount (signed), date, category, text }], name only for lines of a bank. */
	const learner = (samples, cats0 = []) => {
		const same = new Map(), tokens = new Map()
		for (const s of samples) {
			if (!s.category) continue
			const kind = s.amount > 0 ? '+' : '-', key = keyOf(s)
			if (key) { const k = kind + key; same.set(k, [...(same.get(k) || []), s]) }
			for (const w of [...words(`${s.name || ''} ${s.message || ''} ${s.text || ''}`), ...(s.name ? ['=' + s.amount] : [])]) {
				const k = kind + w
				if (!tokens.has(k)) tokens.set(k, new Map())
				const m = tokens.get(k)
				m.set(s.category, (m.get(s.category) || 0) + 1)
			}
		}
		return (l) => {
			const kind = l.amount > 0 ? '+' : '-', mine = (same.get(kind + keyOf(l)) || []).slice().sort((a, b) => b.date.localeCompare(a.date))
			const score = new Map(), add = (c, n) => score.set(c, (score.get(c) || 0) + n)
			const told = words(l.message), sum = (m) => [...m.values()].reduce((a, b) => a + b, 0)
			// The same sender or receiver before: what is recent counts more, and so does the same message.
			const weigh = mine.map((s) => ({ s, w: 0.5 ** (months(s.date, l.date) / 9) * (1 + 3 * told.filter((w) => words(s.message + ' ' + s.text).includes(w)).length) * (s.amount === l.amount ? 1.5 : 1) }))
			const all = weigh.reduce((t, x) => t + x.w, 0)
			for (const x of weigh) add(x.s.category, 2 * Math.min(1, 0.4 + 0.3 * mine.length) * x.w / all)
			// Words that were used for one category more than for the others.
			let proof = 0
			for (const w of new Set([...told, ...words(l.name), '=' + l.amount])) {
				const m = tokens.get(kind + w)
				if (!m) continue
				const n = sum(m), part = told.includes(w) || w[0] === '=' ? 1 : 0.5
				for (const [c, k] of m) add(c, part * Math.min(1, n / 3) * (k / n) ** 2)
			}
			// The name of a category in the message says more than a habit.
			const called = new Set(cats0.filter((c) => (c.kind === 'income') === (l.amount > 0) && words(c.name).some((w) => told.some((t) => t.startsWith(w) || (w.startsWith(t) && t.length > 4)))).map((c) => c.id))
			for (const c of called) add(c, 1.5)
			const [first, second] = [...score].sort((a, b) => b[1] - a[1])
			if (!first) return { category: null, sure: false, like: mine }
			const cats = new Set(mine.slice(0, 6).map((s) => s.category)), lead = first[1] > 2.2 * (second?.[1] || 0)
			// Sure = always the same with this name, and the amount or a word says so too. What someone pays in can be anything, what a shop or a bank takes seldom is.
			for (const w of [...told, '=' + l.amount]) { const m = tokens.get(kind + w), n = m ? sum(m) : 0; if (n > 1 && (m.get(first[0]) || 0) / n >= 0.8) proof++ }
			const same1 = cats.size === 1 && mine.length > 1 && cats.has(first[0])
			// Not as usual: a much larger amount than ever, or words that were never used with this name.
			const most = mine.map((s) => Math.abs(s.amount)).sort((a, b) => a - b)[Math.floor(mine.length * 0.9)] || Infinity
			const odd = Math.abs(l.amount) > 3 * most || (mine.length > 0 && l.amount > 0 && told.length > 0 && !told.some((w) => mine.some((s) => words(`${s.message} ${s.text}`).includes(w)))) || (called.size > 0 && !called.has(first[0]))
			return { category: first[0], like: mine, sure: lead && !odd && !(cats.size && !cats.has(first[0])) && ((same1 && (l.amount < 0 || l.costs || mine.length > 5)) || (proof > 0 && first[1] >= 1.2)) }
		}
	}

	const DAY = /(20\d\d)(\d\d)(\d\d)-[0-9a-f]+-.*PQ/i // Payconiq pays out a day's takings with that day in the message
	const nice = (t) => t && t === t.toUpperCase() && /[A-Z]{3}/.test(t) ? t.toLowerCase().replace(/(^|[\s\-/.(&])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : t
	/** What to call it in the journal: as last time when that was always the same, else what the bank says. */
	const name = (l, like = []) => {
		const d = l.message.match(DAY)
		if (d) return `Betaald met Payconiq op ${Number(d[3])}/${Number(d[2])}`
		const last = like.slice(0, 3).map((s) => s.text).filter(Boolean)
		if (last.length > 1 && last[0] === last[1] && !/\d/.test(last[0])) return last[0]
		const who = nice(l.name), what = l.digits || /^[\w./-]*\d[\w./-]{9,}$/.test(l.message.split(' ')[0]) ? '' : l.message
		if (!what && last[0] && !/\d/.test(last[0])) return last[0]
		return (what ? what[0].toUpperCase() + what.slice(1) + (who ? ` (${who})` : '') : who || 'Verrichting').slice(0, 300)
	}

	/** The message as a person wants to read it: without the long codes of the bank. */
	const said = (l) => { const d = l.message.match(DAY); return d ? $t`Payconiq van ${Number(d[3])}/${Number(d[2])}` : l.message.split(' ').filter((w) => !/^(?=.*\d)[\w./-]{18,}$/.test(w)).join(' ') }

	/**
	 * For every line of an account: is it in the books already, and if not, what is it?
	 * o = { id: account, lines, from, until, entries: [{ id, account, date, amount, text, category }], done: Map(ref -> { state, entry }), open: lines of the bank that wait,
	 *       samples, own: Map(iban -> account id), fees: [{ id, who, left, digits, words }], cats: [{ id, name, kind }] }
	 */
	const propose = (o) => {
		const live = new Set(o.entries.map((e) => e.id)), used = new Set([...o.done.values()].map((d) => d.entry).filter(Boolean))
		const rows = o.lines.map((l) => ({ ...l, state: 'new' })), days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000
		for (const r of rows) {
			const d = o.done.get(r.ref)
			if (d && (d.state !== 'booked' || !d.entry || live.has(d.entry))) Object.assign(r, { state: d.state === 'skipped' ? 'skipped' : 'done', entry: d.entry })
		}
		// The nearest day first over all lines, so that ten equal fees each find their own booking. Another day only within what these statements cover.
		const mine = o.entries.filter((e) => e.account === o.id && !used.has(e.id))
		// Who pays something that is still open, with its own reference, is not in the books yet: another booking of the same amount is someone else's.
		const due = (r) => r.digits && o.fees.some((f) => f.digits === r.digits && f.left === r.amount)
		for (const far of [0, 1, 2, 3, 4, 5, 6, 7]) {
			for (const r of rows.filter((x) => x.state === 'new')) {
				const e = mine.filter((x) => !used.has(x.id) && x.amount === r.amount && days(x.date, r.date) === far && (!far || (x.date >= o.from && x.date <= o.until)))
				const best = e.find((x) => words(r.name + ' ' + r.message).some((w) => words(x.text).includes(w))) || (due(r) ? null : e[0])
				if (best) { used.add(best.id); Object.assign(r, { state: 'found', entry: best.id, was: best, far }) }
			}
		}
		const byId = new Map(o.entries.map((e) => [e.id, e]))
		const guess = learner([...o.samples, ...rows.filter((r) => r.entry && byId.get(r.entry)?.category).map((r) => ({ name: r.name, message: r.message, costs: r.costs, amount: r.amount, date: r.date, category: byId.get(r.entry).category, text: byId.get(r.entry).text }))], o.cats)
		const like = (kind, test) => o.cats.find((c) => c.kind === kind && test.test(c.name))?.id || null
		const moved = (id) => o.cats.some((c) => c.id === id && /transfer|overboeking/i.test(c.name))
		const feeUsed = new Set(), halfUsed = new Set(), waits = [...(o.open || [])]
		for (const r of rows) {
			if (r.state === 'done') continue
			const kind = r.amount > 0 ? 'income' : 'expense', abs = Math.abs(r.amount), g = guess(r)
			Object.assign(r, { category: g.category, text: name(r, g.like), sure: g.sure, why: g.category ? g.like.length ? $t('zoals vorige keer') : $t('op basis van de woorden') : '', other: null, fee: null, line: null, half: null })
			if (r.costs && !g.like.length) r.text = 'Bankkosten'
			if (r.costs && g.like.length && r.category) r.sure = true
			if (r.state === 'found') continue
			const w = waits.findIndex((x) => x.amount === r.amount && x.date === r.date)
			if (w >= 0) r.line = waits.splice(w, 1)[0].id
			const to = r.iban && o.own.get(r.iban)
			if (to && to !== o.id) {
				// The other account may have its half already, from its own statement.
				const half = o.entries.find((e) => e.account === to && e.amount === -r.amount && days(e.date, r.date) <= 3 && !halfUsed.has(e.id) && (!e.category || moved(e.category)))
				if (half) halfUsed.add(half.id)
				Object.assign(r, { other: half ? null : to, half: half?.id || null, category: like(kind, /transfer|overboeking/i), sure: true, why: half ? $t('eigen rekening, de andere kant staat er al') : $t('eigen rekening'), text: `Overboeking ${r.amount > 0 ? 'van' : 'naar'} ${o.names?.get(to) || 'eigen rekening'}` })
				continue
			}
			if (kind === 'income') {
				const said = new Set(words(r.message + ' ' + r.name)), open = o.fees.filter((f) => !feeUsed.has(f.id) && f.left === abs)
				const exact = r.digits && open.find((f) => f.digits === r.digits), named = open.filter((f) => f.words.length > 1 && f.words.every((x) => said.has(x)))
				const f = exact || (named.length === 1 ? named[0] : null)
				if (f) { feeUsed.add(f.id); Object.assign(r, { fee: f.id, category: f.text ? f.category : like('income', /^lidgeld/i), text: f.text || `Lidgeld ${f.who}`, sure: !!exact, why: $t`${exact ? $t('mededeling') : $t('naam en bedrag')} van ${f.text ? $t('een bestelling') : exact ? $t('het lidgeld') : $t('een open lidgeld')}` }); continue }
			}
			if (!r.category && r.costs) Object.assign(r, { category: like('expense', /bankkost|^bank/i), sure: true, why: $t('kosten van de bank') })
			// Between two own accounts, but which one is not known: then a person says so.
			if (r.category && moved(r.category)) Object.assign(r, { category: null, sure: false, why: $t('lijkt een overboeking: kies de rekening') })
		}
		rows.extra = mine.filter((e) => !used.has(e.id) && e.date >= o.from && e.date <= o.until)
		return rows
	}

	root.TtcCoda = { read, parse, line, unzip, propose, learner, words, name, said }
})(typeof window === 'undefined' ? globalThis : window)
