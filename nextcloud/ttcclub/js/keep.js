/** Puts the page with its files in a cache of this phone, so that it opens without internet (see mine-sw.js). */
window.ttcPack = async (set, CACHE, more = [], films = false) => {
	await navigator.serviceWorker.register(set.base + '/sw.js', { scope: set.base })
	const res = await fetch(set.base, { credentials: 'same-origin' })
	if (!res.ok || res.redirected) throw new Error($t('Dat lukte niet. Probeer opnieuw.'))
	// Read from the page itself: after a new version these are the files of that version.
	const doc = new DOMParser().parseFromString(await res.clone().text(), 'text/html'), abs = (u) => new URL(u, location.origin).href
	const want = [...doc.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')).concat([...doc.querySelectorAll('link[rel=stylesheet], link[rel=icon], link[rel=apple-touch-icon]')].map((l) => l.getAttribute('href')), doc.body.dataset.logo).map(abs)
	want.push(...want.filter((u) => u.includes('css/mine.css')).map((u) => new URL('fonts/archivo-kop.woff2', u).href)) // the letters of the titles
	const film = want.find((u) => u.includes('js/vendor/film.js'))
	if (film && films) want.push(film.replace('film.js', 'film3d.js'), ...['skin.jpg', 'shoes.jpg', 'hair.webp', 'eyes.webp'].map((n) => film.replace(/js\/vendor\/film\.js.*/, 'img/3d/' + n)))
	want.push(...more.map(abs))
	const c = await caches.open(CACHE), there = new Set((await c.keys()).map((r) => r.url)), todo = want.filter((u) => !there.has(u))
	while (todo.length) await Promise.all(todo.splice(0, 6).map((u) => c.add(new Request(u, { credentials: 'same-origin' }))))
	await c.put(abs(set.base), res) // last: the page is only there when all its files are
	const all = new Set([...want, abs(set.base)])
	for (const u of there) if (!all.has(u)) await c.delete(u)
}
/** The same for a member, once for each version of the page; without the films. */
window.ttcPack.page = async (set) => {
	if (!('serviceWorker' in navigator && 'caches' in window)) return
	const now = JSON.stringify([...document.querySelectorAll('script[src], link[href]')].map((x) => x.src || x.href).concat(Object.values(set)))
	try { if (localStorage.getItem('ttc-page') === now && await caches.has('ttc-page')) return } catch { return }
	await window.ttcPack(set, 'ttc-page')
	try { localStorage.setItem('ttc-page', now) } catch { /* then again next time */ }
}
window.ttcPack.drop = (name) => { if ('caches' in window) caches.delete(name).catch(() => {}) }

/* A training without internet, for a trainer: what is needed in the hall stands on the phone beforehand, and what is filled in there waits
   until there is internet. The page, the drawings and the films are in the cache (see mine-sw.js), the trainings in this browser.
   Signing out as a trainer clears it; what was not sent yet belongs to one trainer and is never sent for another. */
window.ttcKeep = (k) => {
	'use strict'
	const { api, set, today, changed, say } = k, CACHE = 'ttc-keep', MAX = 30 * 86400000, FRESH = 600000
	const can = 'serviceWorker' in navigator && 'caches' in window
	const read = (n) => { try { return JSON.parse(localStorage.getItem(n)) } catch { return null } }
	const write = (n, v) => { try { v ? localStorage.setItem(n, JSON.stringify(v)) : localStorage.removeItem(n); return true } catch { return false } }
	let S = read('ttc-keep'), Q = read('ttc-keep-queue') || { id: null, list: [] }, offline = false, busy = null, packing = null, wrong = ''
	if (S && Date.now() - S.at > MAX) { S = null; write('ttc-keep', null) }
	const save = () => { if (S) write('ttc-keep', S) }
	const queue = () => { if (!write('ttc-keep-queue', Q.list.length ? Q : null)) say($t('Je gsm heeft geen plaats meer. Laat dit scherm open tot er weer internet is.'), true) }

	/** The same change as the server makes, so that it shows at once. */
	const local = (path, b) => {
		if (!S) return
		const [, what, id] = path.split('/'), t = S.d.trainings.find((x) => x.id === (b.training || id)), r = S.rates[id || b.training]
		if (what === 'presence' && t) for (const p of t.players) if (p.id in b.status) { p.status = b.status[p.id]; const x = r?.players.find((y) => y.id === p.id); if (x) x.there = p.status ? ['present', 'late'].includes(p.status) : p.reply !== 'no' }
		if (what === 'training' && t) for (const n of ['plan', 'report']) if (n in b) t[n] = b[n]
		if (what === 'trial' && t) for (const x of t.trials) if (x.id === b.id) x.came = b.came === null ? null : b.came ? 'yes' : 'no'
		if (what === 'rate' && r) {
			const { item, player, own, ...rest } = b.values
			if (player) Object.assign(r.views[player] ||= {}, rest)
			if (item) { const s = Object.assign(r.scores[item] ||= { score: null, hard: null, note: null, own: {} }, rest); for (const [p, v] of Object.entries(own || {})) if (v === null) delete s.own[p]; else s.own[p] = v }
		}
	}

	/** Sends what waits, in the order in which it was done. What the club refuses is told and left out. */
	const send = async () => {
		while (Q.list.length) {
			const x = Q.list[0]
			try { await api('POST', x.path, x.body) } catch (e) {
				if (e.offline || e.out || !(e.status >= 400 && e.status < 500)) throw e
				wrong = e.message
			}
			Q.list.shift(); queue()
		}
	}
	const get = async () => {
		const d = await api('GET', 'trainer')
		offline = false
		if (Q.list.length && Q.id !== d.id) { Q = { id: d.id, list: [] }; queue() }
		if (S?.d.id !== d.id) S = { at: 0, packed: 0, d, programs: {}, rates: {} }
		if (!Q.list.length) return d
		const n = Q.list.length
		try { await send() } catch (e) { if (e.offline) offline = true; if (e.out) throw e; return null }
		say(wrong ? $t`Niet alles is aanvaard: ${wrong}` : n === 1 ? $t('De wijziging is verstuurd.') : $t`${n} wijzigingen zijn verstuurd.`, !!wrong); wrong = ''
		S.packed = 0
		return api('GET', 'trainer')
	}
	/** What the trainer sees: from the club, or what is on this phone when there is no internet. */
	const load = () => busy ||= (async () => {
		try {
			const d = await get()
			if (d) { S.d = d; S.at = Date.now(); save(); pack().catch(() => {}) }
		} catch (e) { if (!e.offline || !S) throw e; offline = true } finally { busy = null }
		if (today() > S.d.today) S.d.today = today()
		return S.d
	})()
	/** Writes it, or keeps it until there is internet. Gives what the server said, or null when it waits. */
	const post = async (path, body) => {
		if (!Q.list.length) try { const got = await api('POST', path, body); offline = false; if (got.trainings) { S.d = got; S.at = Date.now() } local(path, body); save(); return got } catch (e) { if (!e.offline || !S) throw e; offline = true }
		Q.id = S.d.id; Q.list.push({ path, body }); queue(); local(path, body); save()
		if (!offline) load().then(changed).catch(() => {})
		return null
	}
	/** One answer of the server, or else the one on the phone. */
	const ask = async (path, id, from, pick) => {
		if (!offline && !Q.list.length) try { const got = pick(await api('GET', `${path}/${id}`)); if (S) { S[from][id] = got; save() } return got } catch (e) { if (!e.offline) throw e; offline = true }
		return S?.[from][id] || (() => { throw new Error($t('Dit staat niet op je gsm. Het kan zodra er weer internet is.')) })()
	}

	// --- putting it on the phone ---
	const files = (names) => window.ttcPack(set, CACHE, names.map((n) => `${set.base}/api/trainer/drawing/${encodeURIComponent(n)}?v=1`), true)
	const pack = async (now = false) => !can || (!now && Date.now() - S.packed < FRESH) ? null : packing ||= (async () => {
		try {
			const got = await api('GET', 'trainer/pack')
			if (!Q.list.length) { S.programs = got.programs; S.rates = got.rates }
			await files([...new Set(Object.values(got.programs).flat().flatMap((b) => b.items).map((i) => i.draw).filter(Boolean))])
			if (!S) return // signed out meanwhile
			S.packed = Date.now(); save()
			navigator.storage?.persist?.().catch(() => {})
		} finally { packing = null; changed() }
	})()
	const clear = async () => { S = null; offline = false; write('ttc-keep', null); if ('caches' in window) await caches.delete(CACHE).catch(() => {}) }

	const again = () => { if (!document.hidden && S && (offline || Q.list.length)) load().then(changed).catch(() => {}) }
	addEventListener('online', again)
	setInterval(again, 30000)
	return {
		can, load, post, pack, clear, kept: () => !!S, data: () => S.d,
		program: (id) => ask('trainer/program', id, 'programs', (x) => x.blocks), rate: (id) => ask('trainer/rate', id, 'rates', (x) => x),
		has: (id) => S?.programs[id], put: (id, blocks) => { if (S) { S.programs[id] = blocks; S.packed = 0; save() } },
		state: () => ({ offline, waiting: Q.list.length, at: S?.at, packed: S?.packed, packing: !!packing }),
		/** Before signing out: nothing that was filled in may get lost. */
		empty: async () => { if (Q.list.length) await load(); if (Q.list.length) throw new Error($t('Er staan nog wijzigingen op deze gsm die niet verstuurd zijn. Meld je af wanneer er weer internet is.')) },
	}
}
