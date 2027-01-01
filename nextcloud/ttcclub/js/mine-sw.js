/* Runs on the phone of a member, also when the page is closed: shows a message of the club, and opens the right page on a tap. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
const HOME = self.registration.scope.replace(/\/$/, '')
self.addEventListener('push', (e) => {
	let n = {}
	try { n = e.data.json() } catch { /* the phone wants something shown anyway */ }
	e.waitUntil(self.registration.showNotification(n.title || 'Je club', { body: n.body || 'Er is nieuws.', tag: n.tag, renotify: !!n.tag, data: { at: n.at || '' }, icon: '%ICON%' }))
})
self.addEventListener('notificationclick', (e) => {
	e.notification.close()
	const at = String(e.notification.data?.at || '')
	e.waitUntil((async () => {
		for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
			if (c.url.startsWith(HOME)) { await c.focus(); c.postMessage({ at }); return }
		}
		await self.clients.openWindow(HOME + (at ? '#' + at : ''))
	})())
})

// Without internet: the page for a trainer, with its files, the drawings and the films. The page itself puts them in the cache (see keep.js).
// A member has the page too, without drawings and films.
const kept = async (url) => {
	for (const name of ['ttc-keep', 'ttc-page']) {
		const r = await caches.has(name) && await (await caches.open(name)).match(url, { ignoreVary: true })
		if (r) return r
	}
}
self.addEventListener('fetch', (e) => {
	const r = e.request, u = new URL(r.url)
	if (r.method !== 'GET' || u.origin !== self.location.origin) return
	if (r.mode === 'navigate') {
		if (u.origin + u.pathname.replace(/\/$/, '') !== HOME) return
		e.respondWith((async () => {
			const net = fetch(r), old = await kept(HOME)
			if (!old) return net
			net.catch(() => {})
			try {
				const res = await Promise.race([net, new Promise((_, no) => setTimeout(() => no(new Error('slow')), 5000))])
				if (res.status < 500) return res
			} catch { /* no internet, or hardly */ }
			return old
		})())
	} else if (u.origin + u.pathname.replace(/\/$/, '') === HOME) {
		return // the page reads itself, to see which files a new version has
	} else if (u.pathname.includes('/ttcclub/') && (!u.pathname.includes('/api/') || u.pathname.includes('/api/trainer/drawing/'))) {
		e.respondWith(kept(r.url).then((old) => old || fetch(r)))
	}
})
