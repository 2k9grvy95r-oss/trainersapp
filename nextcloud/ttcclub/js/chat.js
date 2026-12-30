/* The chat, for the Club app and for the page of members alike. No build step. Text always goes in as text, never as HTML. */
window.ttcTalk = (k) => {
	'use strict'
	const { h, api, say, options } = k, coarse = matchMedia('(pointer: coarse)').matches
	const TZ = { timeZone: 'Europe/Brussels' }
	const dayOf = (at) => new Intl.DateTimeFormat('sv-SE', TZ).format(new Date(at))
	const hour = (at) => new Intl.DateTimeFormat('nl-BE', { ...TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(at))
	const dayText = (at) => {
		const d = dayOf(at)
		if (d === dayOf(Date.now())) return 'Vandaag'
		if (d === dayOf(Date.now() - 864e5)) return 'Gisteren'
		const t = new Intl.DateTimeFormat('nl-BE', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(at))
		return t[0].toUpperCase() + t.slice(1)
	}
	const short = (at) => dayOf(at) === dayOf(Date.now()) ? hour(at) : new Intl.DateTimeFormat('nl-BE', { ...TZ, day: 'numeric', month: 'short' }).format(new Date(at))
	const drafts = new Map()

	/** The chats; open(id) shows one. */
	const list = (chats, open) => h('ul', { class: 'tk-list' }, chats.map((c) => h('li', {}, h('button', { type: 'button', class: 'tk-chat', onclick: () => open(c.id) },
		h('span', { class: 'tk-face ' + c.kind, 'aria-hidden': 'true' }, c.kind === 't' ? c.title.replace('Ploeg ', '').slice(0, 2) : c.title.split(' ').map((x) => x[0]).slice(0, 2).join('').toUpperCase()),
		h('span', { class: 'tk-what' }, h('strong', {}, c.title), c.sub && h('span', { class: 'tk-sub' }, c.sub), h('span', { class: 'tk-last' }, c.last ? `${c.last.name}: ${c.last.text}` : 'Nog geen berichten')),
		h('span', { class: 'tk-side' }, c.last && h('span', {}, short(c.last.at)), c.unread > 0 && h('b', { 'aria-label': `${c.unread} nieuw` }, c.unread > 99 ? '99+' : String(c.unread)))))))

	/** People to start a chat with. */
	const people = (all, open) => {
		const box = h('ul', { class: 'tk-list' }), find = h('input', { type: 'search', placeholder: 'Zoeken', 'aria-label': 'Zoeken', oninput: () => fill() })
		const fill = () => box.replaceChildren(...all.filter((x) => x.name.toLowerCase().includes(find.value.toLowerCase())).map((x) => h('li', {}, h('button', { type: 'button', class: 'tk-chat', disabled: !!x.why, onclick: () => open(x.id) }, h('span', { class: 'tk-what' }, h('strong', {}, x.name), (x.why || x.sub) && h('span', { class: 'tk-sub' }, x.why || x.sub))))))
		fill()
		return h('div', { class: 'tk-people' }, all.length > 6 && find, all.length ? box : h('p', {}, 'Er is nog niemand om een gesprek mee te beginnen.'))
	}

	/** One chat. It asks for news every few seconds while it is on the screen. onMeta gets the title and so on. */
	const view = (id, onMeta) => {
		const flow = h('div', { class: 'tk-flow', role: 'log', 'aria-live': 'polite', tabindex: 0, 'aria-label': 'Berichten' }, h('p', { class: 'tk-day' }, 'Laden…'))
		const text = h('textarea', { rows: 1, maxlength: 2000, placeholder: 'Schrijf een bericht', 'aria-label': 'Bericht', value: drafts.get(id) || '' })
		const send = h('button', { type: 'submit', class: 'main primary', 'aria-label': 'Verstuur' }, 'Verstuur')
		const note = h('p', { class: 'tk-note', role: 'alert' })
		let older = [], now = null, sign = '', busy = false
		const grow = () => { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight + 3, 150) + 'px'; drafts.set(id, text.value) }
		/** A question with answers to choose from. Every tap goes to the server at once. */
		const poll = (m) => {
			const p = m.poll
			const vote = async (picks) => {
				take(await api('POST', 'chat/vote', { message: m.id, picks }))
				if (!older.some((x) => x.id === m.id)) return
				const fresh = (await api('GET', `chat/read?chat=${encodeURIComponent(id)}&before=${m.id + 1}`)).messages.find((x) => x.id === m.id)
				if (fresh) { older = older.map((x) => x.id === m.id ? fresh : x); draw(false) }
			}
			const tap = (f) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await f() } catch (x) { say(x.message, true) } b.disabled = false }
			const option = (o, n) => {
				const on = p.mine.includes(n), next = p.many ? (on ? p.mine.filter((x) => x !== n) : [...p.mine, n]) : on ? [] : [n]
				return h('button', { type: 'button', class: 'tk-vote', disabled: p.closed, 'aria-pressed': String(on), onclick: tap(() => vote(next)) }, h('i', { 'aria-hidden': 'true' }), h('span', {}, o.text), h('b', {}, String(o.names.length)),
					h('span', { class: 'cl-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${p.people ? Math.round(o.names.length / p.people * 100) : 0}%` })), o.names.length > 0 && h('small', {}, o.names.join(', ')))
			}
			return h('div', { class: 'tk-poll' + (p.many ? ' many' : ''), role: 'group', 'aria-label': m.text }, p.options.map(option),
				h('span', { class: 'tk-sub' }, [p.closed && 'Afgesloten', p.many && !p.closed && 'Je mag meer antwoorden kiezen', p.people === 1 ? '1 antwoord' : `${p.people} antwoorden`].filter(Boolean).join('. ')), p.may_close && !p.closed && h('button', { type: 'button', class: 'link', onclick: tap(() => vote(null)) }, 'Vraag afsluiten'))
		}
		const askNew = () => {
			const what = h('input', { maxlength: 300 }), list = h('textarea', { rows: 4, placeholder: 'Eén antwoord per regel' }), many = h('input', { type: 'checkbox' })
			k.form('Vraag stellen', [h('label', {}, 'Je vraag', what), h('label', {}, 'Antwoorden', list), h('label', { class: 'tick inline' }, many, 'Meer antwoorden kiezen mag'), h('p', { class: 'small ttc-muted' }, 'Iedereen in de chat ziet wie wat koos.')], 'Vraag versturen',
				async () => take(await api('POST', 'chat', { chat: id, text: what.value, poll: { options: list.value.split('\n').map((x) => x.trim()).filter(Boolean), many: many.checked } }), true))
		}
		const act = (m) => options(`${m.name}, ${hour(m.at)}`, [
			!m.mine && ['Melden aan het bestuur', async () => { await api('POST', 'chat/report', { message: m.id }); say('Gemeld. Iemand van het bestuur bekijkt dit bericht.') }],
			now.may_hide && ['Verbergen voor iedereen', async () => { await api('POST', 'chat/hide', { message: m.id }); older = older.map((x) => x.id === m.id ? { ...x, text: null, hidden_by: 'een trainer' } : x); await load() }]].filter(Boolean))
		const bubble = (m, first) => h('div', { class: 'tk-msg' + (m.mine ? ' mine' : '') + (first ? ' first' : '') }, first && !m.mine && h('span', { class: 'tk-name' }, m.name, m.staff && ' · trainer'),
			m.text === null ? h('p', { class: 'tk-text gone' }, `Verborgen door ${m.hidden_by}`) : (!m.mine || now.may_hide) ? h('button', { type: 'button', class: 'tk-text', title: 'Melden' + (now.may_hide ? ' of verbergen' : ''), onclick: () => { if (!String(getSelection())) act(m) } }, m.text) : h('p', { class: 'tk-text' }, m.text), m.poll && m.text !== null && poll(m), h('time', {}, hour(m.at)))
		const draw = (bottom) => {
			const all = [...older, ...now.messages]
			let day = '', who = ''
			flow.replaceChildren(...[now.more && h('button', { type: 'button', class: 'tk-more', onclick: async (e) => {
				e.target.disabled = true
				try { const got = await api('GET', `chat/read?chat=${encodeURIComponent(id)}&before=${all[0].id}`), high = flow.scrollHeight; older = [...got.messages, ...older]; now.more = got.more; draw(false); flow.scrollTop = flow.scrollHeight - high } catch (x) { say(x.message, true); e.target.disabled = false }
			} }, 'Oudere berichten'), !all.length && h('p', { class: 'tk-day' }, 'Nog geen berichten. Schrijf het eerste.'),
			...all.flatMap((m) => {
				const d = dayOf(m.at), fresh = d !== day, first = fresh || who !== m.name + m.mine
				day = d; who = m.name + m.mine
				return [fresh && h('p', { class: 'tk-day' }, dayText(m.at)), bubble(m, first)]
			})].filter(Boolean))
			if (bottom) flow.scrollTop = flow.scrollHeight
		}
		const take = (got, own) => {
			const next = JSON.stringify([got.messages, got.stopped, got.muted, got.may_ask])
			if (next === sign) return
			const low = flow.scrollHeight - flow.scrollTop - flow.clientHeight < 80, start = sign === ''
			sign = next
			if (older.length && now) { // what moved out of the newest page stays on the screen
				const oldest = got.messages[0]?.id
				older = [...older, ...now.messages.filter((m) => m.id < oldest && !older.some((x) => x.id === m.id))]
				got.more = now.more
			}
			now = got
			form.hidden = !!got.stopped
			asking.hidden = !got.may_ask
			note.textContent = got.stopped === 'me' ? 'Je hebt dit gesprek gestopt.' : got.stopped ? 'Dit gesprek is gestopt.' : ''
			draw(start || own || low)
			onMeta?.(got, load)
		}
		const load = async () => take(await api('GET', `chat/read?chat=${encodeURIComponent(id)}`))
		const asking = h('button', { type: 'button', class: 'tk-ask', hidden: true, title: 'Vraag stellen', 'aria-label': 'Vraag stellen', onclick: askNew }, '?')
		const form = h('form', { class: 'tk-write', onsubmit: async (e) => {
			e.preventDefault()
			if (busy || !text.value.trim()) return
			busy = send.disabled = true
			note.textContent = ''
			const sent = text.value
			try { const got = await api('POST', 'chat', { chat: id, text: sent }); if (text.value === sent) text.value = ''; grow(); take(got, true) } catch (x) { note.textContent = x.message }
			busy = send.disabled = false
			text.focus()
		} }, asking, text, send)
		text.addEventListener('input', grow)
		text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !coarse && !e.isComposing) { e.preventDefault(); form.requestSubmit() } })
		const box = h('div', { class: 'tk' }, flow, note, form)
		load().catch((e) => { if (!e.out) { flow.replaceChildren(); note.textContent = e.message; form.hidden = true } })
		setTimeout(grow)
		const t = setInterval(() => { if (!box.isConnected) return clearInterval(t); if (!document.hidden && !busy) load().catch(() => {}) }, 5000)
		return box
	}
	return { list, people, view, hour, dayText }
}
