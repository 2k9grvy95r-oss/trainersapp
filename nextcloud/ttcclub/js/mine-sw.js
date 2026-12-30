/* Runs on the phone of a member, also when the page is closed: shows a message of the club, and opens the right page on a tap. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
const HOME = self.registration.scope.replace(/\/$/, '')
self.addEventListener('push', (e) => {
	let n = {}
	try { n = e.data.json() } catch { /* the phone wants something shown anyway */ }
	e.waitUntil(self.registration.showNotification(n.title || 'Je club', { body: n.body || 'Er is nieuws.', tag: n.tag, renotify: !!n.tag, data: { at: n.at || '' }, icon: '%ICON%', lang: 'nl' }))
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
