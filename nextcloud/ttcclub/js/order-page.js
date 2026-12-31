/* The page to order without signing in. */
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
	const { form, receipt, day } = window.ttcOrder(h)
	const api = async (method, path, body) => {
		let res
		try { res = await fetch(set.at + path, { method, headers: { 'X-Bestellen': '1', 'Content-Type': 'application/json', Accept: 'application/json' }, body: body && JSON.stringify(body) }) } catch { throw new Error($t('Geen verbinding. Probeer opnieuw.')) }
		const json = await res.json().catch(() => null)
		if (res.status === 429) throw new Error($t('Dat waren veel pogingen. Wacht enkele minuten en probeer opnieuw.'))
		if (!res.ok || !json) throw new Error($tx(json?.error) || $t('Dat lukte niet. Probeer opnieuw.'))
		return json
	}
	const copy = (text) => { const b = h('button', { type: 'button', 'aria-label': $t('Kopieer ') + text }, $t('Kopiëren')); b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); b.textContent = $t('Gekopieerd') } catch { b.textContent = $t('Lukt niet') } }); return b }
	const page = (title, under, ...body) => { box.replaceChildren(h('header', { class: 'top' }, h('p', {}, set.club), h('h1', {}, title)), h('main', {}, h('section', { class: 'card' }, under && h('p', {}, under), body), $langs(h))); scrollTo(0, 0) }
	const KEEP = 'ttc-order-' + set.at.split('/').pop()
	const start = async () => {
		const m = await api('GET', '/menu')
		const when = day(m.day)[0].toUpperCase() + day(m.day).slice(1)
		const thanks = (o) => page($t('Bedankt voor je bestelling'), `${m.title}, ${day(m.day)}`, receipt(o, copy), h('p', { class: 'small' }, $t('Neem een schermafbeelding, dan heb je alles bij de hand.')), m.open && h('button', { type: 'button', onclick: () => { try { localStorage.removeItem(KEEP) } catch { /* private window */ } ask() } }, $t('Nog iets bestellen')))
		const ask = () => m.open ? page(m.title, $t`${when}. Bestellen kan tot en met ${day(m.until)}.`, form(m, { send: async (order) => { const o = await api('POST', '', { order }); try { localStorage.setItem(KEEP, JSON.stringify(o)) } catch { /* private window */ } thanks(o) } })) : page(m.title, when, h('p', {}, $t('Bestellen kan nu niet (meer). Heb je een vraag? Neem contact op met de club.')))
		let had = null
		try { had = JSON.parse(localStorage.getItem(KEEP) || 'null') } catch { /* nothing kept */ }
		had?.lines && had.event === m.event ? thanks(had) : ask()
	}
	start().catch((e) => page($t('Bestellen'), null, h('p', {}, e.message)))
})()
