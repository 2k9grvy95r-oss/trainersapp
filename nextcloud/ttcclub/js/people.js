/* Everyone of the club in one place: which account of Nextcloud and which groups they have, and what a group may do. Only for an administrator. See People.php. */
window.ttcPeople = (k) => {
	'use strict'
	const { h, api, btn, say, ask, main, page, choose, code, send } = k
	let d = null, search = '', only = ''
	const LEVEL = { '': 'Geen toegang', read: 'Bekijken', write: 'Bekijken en wijzigen' }
	const place = () => location.hash.slice(1).split('/').slice(1).map(decodeURIComponent)
	const to = (...x) => '#' + ['personen', ...x.map(encodeURIComponent)].join('/')
	const note = (...x) => h('p', { class: 'ttc-muted ttc-small' }, x)
	const tag = (text, c = '') => h('span', { class: 'ttc-tag ' + c }, text)
	const save = async (path, body, text) => { d = await api('POST', 'people/' + path, body); view(); if (text) say(text) }
	const group = (id) => d.groups.find((g) => g.id === id)
	const many = (n, one, more) => `${n} ${n === 1 ? one : more}`
	const roles = (p) => [...p.roles, ...(p.account?.admin ? ['Beheerder van Nextcloud'] : [])]
	const userName = (uid) => d.users.find((u) => u.uid === uid)?.name || uid
	const first = (p) => p.name.split(' ')[0]

	// --- one person ---
	const link = (p) => {
		const taken = new Set(d.people.filter((x) => x.account && x.roles.length).map((x) => x.account.uid))
		const s = choose(d.users.map((u) => [u.uid, `${u.name} (${u.uid})${taken.has(u.uid) ? ', al gekoppeld' : ''}`]), p.hint)
		ask(`${p.name} koppelen`, [h('label', {}, 'Account van Nextcloud', s),
			h('p', {}, `${first(p)} opent daarna de eigen pagina zonder code, zolang dat account aangemeld is. In groepen die ook in Nextcloud staan, komt dat account er vanzelf bij, met de mappen en rechten van die groep.`),
			note('Kijk goed na of dit account echt van deze persoon is. Bestaat er nog geen account, maak het dan eerst bij ', h('a', { href: OC.generateUrl('/settings/users'), target: '_blank', rel: 'noopener' }, 'Accounts in Nextcloud'), '. Dat is alleen nodig voor wie aan de documenten of het beheer moet.')],
		[['Koppelen', async () => { if (!s.value) throw new Error('Kies een account.'); await save('link', { id: p.id, uid: s.value }, 'Gekoppeld.'); open(d.people.find((x) => x.account?.uid === s.value)) }, 'primary']])
	}
	const unlink = (p) => ask(`${p.name} loskoppelen?`, h('p', {}, `Het account ${p.account.uid} blijft in Nextcloud bestaan en houdt zijn groepen. Moet het echt weg of dicht, doe dat dan bij Accounts in Nextcloud. ${first(p)} heeft voor de eigen pagina dan weer een code nodig.`),
		[['Loskoppelen', async () => { await save('unlink', { id: p.id }, 'Losgekoppeld.'); open(d.people.find((x) => x.name === p.name && !x.account)) }, 'error']])
	const pick = (p) => {
		const boxes = d.groups.map((g) => [g, h('input', { type: 'checkbox', checked: p.groups.includes(g.id), disabled: g.fixed && !!p.account })])
		ask(`Groepen van ${p.name}`, boxes.length ? [boxes.map(([g, b]) => h('label', { class: 'inline' }, b, h('span', {}, g.name, g.gid ? h('span', { class: 'ttc-muted ttc-small' }, g.fixed ? ' (buiten Nextcloud beheerd)' : ' (ook in Nextcloud)') : null))),
			note(p.account ? 'Een groep die ook in Nextcloud staat, geeft het account toegang tot de mappen en onderdelen van die groep.' : `${first(p)} heeft geen account van Nextcloud. De groep geeft dan nog geen toegang tot mappen of onderdelen van Club.`)] : h('p', {}, 'Er zijn nog geen groepen.'),
		boxes.length ? [['Bewaren', async () => save('member', { id: p.id, groups: boxes.filter(([, b]) => b.checked).map(([g]) => g.id) }, 'Bewaard.'), 'primary']] : [])
	}
	const give = async (p) => {
		const got = await code(p.door.who), c = got.codes[0], url = `${got.url}#code=${c.code}`
		d = await api('GET', 'people'); view()
		send(`Code voor ${p.name}`, url, 'Je code voor de club', `Dag ${first(p)}\n\nMet deze link open je de app van ${got.club || 'de club'}:\n${url}\n\nVraagt de app je code? Die is ${c.code}. Ze werkt 14 dagen, op hoogstens drie toestellen. Geef ze niet door.`, { email: c.mail })
	}
	const may = (p) => {
		const out = new Map()
		for (const g of p.groups.map(group)) for (const [part, l] of Object.entries(g?.rights || {})) if (out.get(part) !== 'write') out.set(part, l)
		return d.parts.filter((x) => out.has(x.part) || (p.account?.admin && !x.strict)).map((x) => [x.label, p.account?.admin && !x.strict ? 'write' : out.get(x.part)])
	}
	const one = (p) => {
		const rights = p.account?.on ? may(p) : []
		return [
			h('a', { class: 'ttc-back', href: to() }, '← Personen'), h('h2', {}, p.name),
			h('section', { class: 'ttc-card' }, h('h3', {}, 'Rol in de club'), p.roles.length ? h('p', {}, p.roles.join(', '), p.of.length ? ` van ${p.of.join(' en ')}` : '') : h('p', {}, 'Deze persoon heeft alleen een account van Nextcloud. Is het ook een lid, ouder of trainer? Open die persoon en koppel dit account.'),
				p.roles.includes('Trainer') && h('p', {}, h('a', { href: '#account/' + p.trainer.id }, 'De groepen als trainer en de code'))),
			h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Account van Nextcloud'), p.roles.length > 0 && (p.account ? btn('Loskoppelen', async () => unlink(p)) : btn('Koppelen', async () => link(p), p.hint ? 'primary' : ''))),
				p.account ? h('p', {}, h('strong', {}, p.account.name), ` (${p.account.uid}) `, p.account.gone ? tag('Bestaat niet meer', 'bad') : p.account.on ? tag('Gekoppeld', 'ok') : tag('Uitgeschakeld', 'bad'))
					: h('p', {}, 'Geen. Dat is alleen nodig voor wie aan de documenten of het beheer moet.'),
				p.hint && note(`Er is een account met dezelfde naam of hetzelfde e-mailadres: ${userName(p.hint)}.`)),
			h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Groepen'), btn('Wijzigen', async () => pick(p))), p.groups.length ? h('ul', { class: 'ttc-list' }, p.groups.map(group).filter(Boolean).map((g) => h('li', {}, h('a', { href: to('groepen', g.id) }, g.name)))) : h('p', {}, 'In geen enkele groep.')),
			p.account && h('section', { class: 'ttc-card' }, h('h3', {}, 'Mag in het beheer van Club'), rights.length ? h('dl', { class: 'ttc-facts' }, rights.map(([a, l]) => h('div', {}, h('dt', {}, a), h('dd', {}, LEVEL[l])))) : h('p', {}, 'Niets.'), p.account.admin && note('Een beheerder van Nextcloud ziet alles, behalve blessures en evaluaties. Daarvoor is ook een groep nodig. Wie beheerder is, kies je alleen in Nextcloud zelf.')),
			p.door && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Eigen pagina op de gsm'), d.open && btn(p.door.code || p.door.devices ? 'Nieuwe code' : 'Code maken', async () => give(p))),
				h('p', {}, !d.open ? 'De toegang voor leden staat nog uit.' : p.door.devices ? `Aangemeld op ${many(p.door.devices, 'toestel', 'toestellen')}.` : p.door.code ? 'De code is gegeven en nog niet gebruikt.' : p.account ? 'Nog niet geopend. Met het account van Nextcloud is geen code nodig.' : 'Nog geen code.')),
		]
	}
	const open = (p) => { if (p) location.hash = to(p.id); else location.hash = to() }

	// --- groups ---
	const add = () => {
		const name = h('input', { maxlength: 60, required: true }), cloud = h('input', { type: 'checkbox' })
		ask('Nieuwe groep', [h('label', {}, 'Naam', name), h('label', { class: 'inline' }, cloud, 'Maak ze ook in Nextcloud'), note('Dat laatste is nodig als de groep mappen in Nextcloud of onderdelen van Club mag gebruiken. Je kunt het ook later doen.')],
			[['Maken', async () => { await save('group', { name: name.value, cloud: cloud.checked }, 'De groep is gemaakt.') }, 'primary']])
	}
	const bind = (g) => {
		const s = choose(d.groups.filter((x) => x.id.startsWith('g')).map((x) => [x.gid, x.name]))
		s.options[0].textContent = `Maak een nieuwe groep “${g.name}”`
		ask(`${g.name} koppelen aan Nextcloud`, [h('label', {}, 'Groep in Nextcloud', s), h('p', {}, 'Wie in deze groep zit en een account heeft, komt ook in de groep van Nextcloud, met de mappen en rechten daarvan. Daarna is het één groep: wijzig je ze hier of in Nextcloud, dan klopt het op beide plaatsen.')],
			[['Koppelen', async () => { await save('bind', { id: g.id, gid: s.value || null }, 'Gekoppeld.') }, 'primary']])
	}
	const rights = (g) => {
		const rows = d.parts.map((p) => { const s = h('select', { 'aria-label': p.label }, Object.entries(LEVEL).map(([v, t]) => h('option', { value: v }, t))); s.value = g.rights[p.part] || ''; return [p, s] })
		ask(`Wat mag ${g.name}?`, [h('div', { class: 'ttc-access' }, rows.map(([p, s]) => [h('span', {}, p.label, p.strict ? h('span', { class: 'ttc-muted ttc-small' }, ' (gevoelig)') : null), s])), note('Dit geldt voor iedereen in de groep met een account van Nextcloud.')],
			[['Bewaren', async () => save('rights', { id: g.id, rights: Object.fromEntries(rows.filter(([, s]) => s.value).map(([p, s]) => [p.part, s.value])) }, 'Bewaard.'), 'primary']])
	}
	const people = (g) => {
		const boxes = d.people.map((p) => [p, h('input', { type: 'checkbox', checked: g.people.includes(p.id), disabled: g.fixed && !!p.account })]), find = h('input', { type: 'search', placeholder: 'Zoeken', 'aria-label': 'Zoeken' })
		const lines = boxes.map(([p, b]) => h('label', { class: 'inline' }, b, h('span', {}, p.name, h('span', { class: 'ttc-muted ttc-small' }, ` ${[...p.roles, !p.account && g.gid && 'geen account'].filter(Boolean).join(', ')}`))))
		find.addEventListener('input', () => boxes.forEach(([p], i) => { lines[i].hidden = !p.name.toLowerCase().includes(find.value.trim().toLowerCase()) }))
		ask(`Wie zit in ${g.name}?`, [find, h('div', { class: 'ttc-scroll', style: 'max-height:45vh;overflow:auto;display:flex;flex-direction:column;gap:6px' }, lines)], [['Bewaren', async () => {
			d = await api('POST', 'people/fill', { id: g.id, people: boxes.filter(([, b]) => b.checked).map(([p]) => p.id) })
			// A group of Nextcloud that keeps someone without an account, gets an id of its own from then on.
			const now = d.groups.find((x) => x.id === g.id || (g.gid && x.gid === g.gid))
			if (now && now.id !== g.id) location.hash = to('groepen', now.id); else view()
			say('Bewaard.')
		}, 'primary']])
	}
	const mails = (g) => { const all = [...new Set(g.people.map((id) => d.people.find((p) => p.id === id)?.mail).filter(Boolean))]; return all.length > 0 && btn('E-mailadressen kopiëren', async () => { try { await navigator.clipboard.writeText(all.join('; ')) } catch { throw new Error('Kopiëren lukt niet in deze browser.') } say(`${many(all.length, 'adres', 'adressen')} gekopieerd.`) }) }
	const circle = (g) => {
		const list = g.people.map((id) => d.people.find((p) => p.id === id)).filter(Boolean), can = Object.entries(g.rights).map(([part, l]) => [d.parts.find((p) => p.part === part)?.label, l]).filter((x) => x[0])
		return [
			h('a', { class: 'ttc-back', href: to('groepen') }, '← Groepen'), h('h2', {}, g.name),
			h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, `Personen (${list.length})`), h('div', { class: 'ttc-row' }, mails(g), btn('Wijzigen', async () => people(g), list.length ? '' : 'primary'))),
				list.length ? h('ul', { class: 'ttc-list' }, list.map((p) => h('li', {}, h('a', { href: to(p.id) }, p.name), g.gid && !p.account ? h('span', { class: 'ttc-muted ttc-small' }, ' nog zonder account') : null))) : h('p', {}, 'Nog niemand.')),
			h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Nextcloud'), !g.gid && h('div', { class: 'ttc-row' }, btn('Koppelen', async () => bind(g)), btn('Groep wissen', async () => ask(`${g.name} wissen?`, h('p', {}, 'Alleen de groep gaat weg. De personen blijven staan.'), [['Wissen', async () => { await save('remove', { id: g.id }, 'Gewist.'); location.hash = to('groepen') }, 'error']])))),
				g.gid ? [h('p', {}, tag('Ook in Nextcloud', 'ok'), ' Een wijziging hier geldt daar meteen, en omgekeerd.'), g.fixed && note('Deze groep wordt buiten Nextcloud beheerd. Wie een account heeft, wijzig je dus niet hier.')] : h('p', {}, 'Deze groep bestaat alleen in Club. Koppel ze als ze mappen of onderdelen van Club moet kunnen gebruiken.')),
			g.gid && h('section', { class: 'ttc-card' }, h('div', { class: 'ttc-row ttc-between' }, h('h3', {}, 'Mag in het beheer van Club'), btn('Wijzigen', async () => rights(g))), can.length ? h('dl', { class: 'ttc-facts' }, can.map(([a, l]) => h('div', {}, h('dt', {}, a), h('dd', {}, LEVEL[l])))) : h('p', {}, 'Niets.')),
		]
	}

	// --- the lists ---
	const tabs = (at) => h('div', { class: 'ttc-row ttc-tabs2', role: 'group', 'aria-label': 'Wat wil je zien?' }, [['', 'Personen', d.people.length], ['groepen', 'Groepen', d.groups.length]].map(([v, t, n]) => h('a', { href: v ? to(v) : to(), 'aria-current': at === v ? 'page' : null }, `${t} (${n})`)))
	const table = (heads, rows) => h('div', { class: 'ttc-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((x, i) => h('th', { class: i > 2 ? 'opt' : '' }, x)))), h('tbody', {}, rows)))
	const status = (p) => p.account ? p.account.gone || !p.account.on ? tag('Account uit', 'bad') : tag('Account', 'ok') : p.hint ? tag('Account gevonden', 'wait') : p.door?.devices || p.trainer?.devices ? tag('Met code', 'ok') : p.door?.code || p.trainer?.code ? tag('Code gegeven', 'wait') : tag('Nog niet')
	const everyone = () => {
		const box = h('div', {}), find = h('input', { type: 'search', class: 'ttc-search', placeholder: 'Zoeken', 'aria-label': 'Zoeken', value: search, oninput: (e) => { search = e.target.value; fill() } })
		const FILTER = { Lid: 'Leden', Ouder: 'Ouders', Trainer: 'Trainers', account: 'Met account van Nextcloud', hint: 'Account nog te koppelen' }
		const pickOne = choose(Object.entries(FILTER), only)
		pickOne.options[0].textContent = 'Iedereen'
		pickOne.setAttribute('aria-label', 'Wie')
		pickOne.addEventListener('change', () => { only = pickOne.value; fill() })
		const fill = () => {
			const list = d.people.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()) && (!only || (only === 'account' ? p.account : only === 'hint' ? p.hint : p.roles.includes(only))))
			box.replaceChildren(list.length ? table(['Naam', 'Rol', 'Toegang', 'Groepen'], list.map((p) => h('tr', {}, h('td', {}, h('a', { class: 'ttc-open', href: to(p.id) }, p.name)), h('td', {}, roles(p).join(', ') || 'Enkel account'), h('td', {}, status(p)), h('td', { class: 'opt' }, p.groups.map((g) => group(g)?.name).filter(Boolean).join(', ') || '–')))) : h('p', { class: 'ttc-muted' }, 'Niemand gevonden.'))
		}
		fill()
		const hints = d.people.filter((p) => p.hint).length
		return [h('h2', {}, 'Personen en groepen'), h('p', { class: 'ttc-intro' }, 'Iedereen van de club staat hier één keer. Leden, ouders en trainers melden zich aan met een code. Alleen wie aan de documenten of het beheer moet, krijgt ook een account van Nextcloud.'), tabs(''),
			hints > 0 && h('p', { class: 'ttc-note' }, `Bij ${many(hints, 'persoon', 'personen')} is een account gevonden dat waarschijnlijk van hen is. Open de persoon en tik op Koppelen.`),
			h('div', { class: 'ttc-row', style: 'margin-bottom:12px' }, find, h('div', { style: 'width:240px' }, pickOne)), h('section', { class: 'ttc-card' }, box)]
	}
	const all = () => [h('h2', {}, 'Personen en groepen'), h('p', { class: 'ttc-intro' }, 'De groepen van Nextcloud staan hier ook. Leden, ouders en trainers vormen vanzelf een groep, die maak je dus niet zelf.'), tabs('groepen'), h('div', { class: 'ttc-row', style: 'margin-bottom:12px' }, btn('Nieuwe groep', async () => add(), 'primary')),
		h('section', { class: 'ttc-card' }, d.groups.length ? table(['Groep', 'Personen', 'Nextcloud', 'Mag in Club'], d.groups.map((g) => h('tr', {}, h('td', {}, h('a', { class: 'ttc-open', href: to('groepen', g.id) }, g.name)), h('td', {}, String(g.people.length)), h('td', {}, g.gid ? tag('Ook in Nextcloud', 'ok') : tag('Alleen in Club')), h('td', { class: 'opt' }, d.parts.filter((p) => g.rights[p.part]).map((p) => p.label).join(', ') || '–')))) : h('p', {}, 'Nog geen groepen.'))]
	const view = () => {
		if (page() !== 'personen' || !d) return
		const [a, b] = place(), g = a === 'groepen' && b && group(b), p = a && a !== 'groepen' && d.people.find((x) => x.id === a)
		main.replaceChildren(...(g ? circle(g) : p ? one(p) : a === 'groepen' ? all() : everyone()).flat().filter(Boolean))
	}
	return { draw: (got) => { d = got; view() } }
}
