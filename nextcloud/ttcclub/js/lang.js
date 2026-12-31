/* The texts in French and English. The code is written in Dutch: $t`${n} van ${m} aanwezig` looks up "{0} van {1} aanwezig" in the
   words of the chosen language (words-fr.js, words-en.js) and shows the Dutch when there is none. What people type is never translated. */
(() => {
	'use strict'
	const words = window.ttcWords || {}, tag = document.documentElement.lang.slice(0, 2), lang = window.ttcWords && ['fr', 'en'].includes(tag) ? tag : 'nl'
	const fill = (text, x) => text.replace(/\{(\d)\}/g, (_, n) => String(x[n] ?? ''))
	window.$lang = lang
	window.$loc = { nl: 'nl-BE', fr: 'fr-BE', en: 'en-GB' }[lang]
	window.$t = (s, ...x) => typeof s === 'string' ? words[s] ?? s : fill(words[s.map((q, i) => q + (i < x.length ? `{${i}}` : '')).join('')] ?? s.map((q, i) => q + (i < x.length ? `{${i}}` : '')).join(''), x)
	// Fixed texts of the server, such as an error: these come as they are, so the ones with a name or number in them are recognised.
	let shapes = null
	window.$tx = (s) => {
		if (typeof s !== 'string' || lang === 'nl') return s
		if (Object.hasOwn(words, s)) return words[s]
		shapes ??= Object.keys(words).filter((k) => /\{\d\}/.test(k) && k.replace(/\{\d\}/g, '').trim().length > 3).sort((a, b) => b.length - a.length)
			.map((k) => { const at = []; return [new RegExp('^' + k.split(/(\{\d\})/).map((p) => /^\{\d\}$/.test(p) ? (at.push(p[1]), '(.+?)') : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '$', 's'), at, k] })
		for (const [re, at, k] of shapes) { const m = s.match(re); if (m) return fill(words[k], Object.fromEntries(at.map((n, i) => [n, words[m[i + 1]] ?? m[i + 1]]))) }
		return s
	}
	/** The choice of the language; the page opens again in it. */
	window.$langs = (h) => h('div', { class: 'langs', role: 'group', 'aria-label': 'Taal, langue, language' }, [['nl', 'Nederlands'], ['fr', 'Français'], ['en', 'English']].map(([k, name]) => h('button', { type: 'button', lang: k, 'aria-pressed': String(k === lang), onclick: () => {
		document.cookie = `ttc_lang=${k}; path=${location.pathname.match(/^.*?\/apps\/ttcclub/)?.[0] ?? '/'}; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`
		location.reload()
	} }, name)))
})()
