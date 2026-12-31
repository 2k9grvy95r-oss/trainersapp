/* The board: who trains without an account of Nextcloud, for which groups, and the code to get in. See Coach.php. */
window.ttcTrainers = (k) => {
	'use strict'
	const { h, api, btn, ask, editor, by, today, show, card, send } = k
	const DATE = (d) => show({ type: 'date' }, d), on = (ms) => DATE(new Date(ms).toISOString().slice(0, 10))
	const mine = (p, r) => { const ids = (p.children.account_group?.records || []).filter((x) => x.data.account === r.id).map((x) => x.data.group); return p.coach.groups.filter((g) => ids.includes(g.id)) }
	const names = (p, r) => mine(p, r).map((g) => g.name).join(', ')
	const allowed = (r) => r.data.active && (!r.data.until || r.data.until >= today())
	const state = (p, r) => { const d = p.coach.door[r.id]; return !allowed(r) ? ['Geen toegang', 'bad'] : d?.devices ? [d.devices === 1 ? 'Aangemeld' : `${d.devices} toestellen`, 'ok'] : d?.code_until ? ['Code gegeven', 'wait'] : ['Nog geen code', ''] }
	const tag = (p, r) => { const [t, c] = state(p, r); return h('span', { class: 'ttc-tag ' + c }, t) }
	const note = (...x) => h('p', { class: 'ttc-muted ttc-small' }, x)
	const groups = (p, r, refresh) => {
		const has = new Set(mine(p, r).map((g) => g.id)), boxes = p.coach.groups.map((g) => [g.id, h('input', { type: 'checkbox', checked: has.has(g.id) }), g.name])
		ask(`Groepen van ${r.data.name}`, boxes.length ? [boxes.map(([, b, n]) => h('label', { class: 'inline' }, b, n)), note('De trainer ziet alleen de spelers van deze groepen.')] : h('p', {}, 'Maak eerst een groep bij Trainingen.'),
			boxes.length ? [['Bewaren', async () => { await api('POST', `trainer/${r.id}/groups`, { groups: boxes.filter(([, b]) => b.checked).map(([id]) => id) }); await refresh() }, 'primary']] : [])
	}
	const code = async (p, r, refresh) => {
		const c = await api('POST', `trainer/${r.id}/code`), url = `${c.url}#code=${c.code}`
		await refresh()
		send(`Code voor ${r.data.name}`, url, 'Je code als trainer', `Dag ${r.data.name.split(' ')[0]}\n\nMet deze link open je de app van de club als trainer:\n${url}\n\nVraagt de app je code? Die is ${c.code}. Ze werkt 7 dagen, op één toestel. Geef ze aan niemand door, want je ziet er namen van spelers.`, r.data)
	}
	const view = {
		add: 'Trainer toevoegen', open: 'page', title: (r) => r.data.name, sort: by((r) => !allowed(r), (r) => r.data.name),
		new: (p, refresh) => editor(p, null, refresh, { title: 'Nieuwe trainer' }),
		columns: (p) => [['Naam', (r) => r.data.name], ['Groepen', (r) => names(p, r) || 'Nog geen'], ['Toegang', (r) => tag(p, r)]],
		note: 'Een trainer in deze lijst heeft geen account van Nextcloud nodig. Hij meldt zich op zijn gsm aan met een code, in dezelfde app als de leden, en ziet alleen de namen en de aanwezigheden van zijn eigen groepen. Wie wel een account van Nextcloud heeft en daar bij een groep met toegang tot Trainingen zit, ziet alle groepen.',
		page: (p, r, refresh) => {
			const d = p.coach.door[r.id], list = mine(p, r)
			return [
				card('Groepen', p.write && btn(list.length ? 'Groepen wijzigen' : 'Groepen kiezen', async () => groups(p, r, refresh), list.length ? '' : 'primary'), list.length ? h('ul', { class: 'ttc-list' }, list.map((g) => h('li', {}, g.name))) : h('p', {}, 'Nog geen groepen. De trainer ziet dan niemand.')),
				card('Toegang', p.write && h('div', { class: 'ttc-row' }, allowed(r) && btn(d ? 'Nieuwe code' : 'Code maken', async () => code(p, r, refresh), d || !list.length ? '' : 'primary'), d && btn('Intrekken', async () => ask('Toegang intrekken?', h('p', {}, `Alle toestellen van ${r.data.name} worden afgemeld en de code werkt niet meer.`), [['Intrekken', async () => { await api('POST', `trainer/${r.id}/close`); await refresh() }, 'error']]))),
					h('p', {}, tag(p, r), ' ', d?.devices ? `Laatst gebruikt op ${on(d.seen_at)}.` : d?.code_until ? `De code werkt tot ${on(d.code_until)}.` : ''),
					h('p', {}, `Ziet van zijn spelers de naam en de aanwezigheden${r.data.contact ? ', en het telefoonnummer (van een minderjarige dat van de ouders)' : ''}. Geen ploegen, opstellingen, blessures, evaluaties, lidgeld of andere gegevens.`),
					note('Wie een maand of twee niets doet, wordt vanzelf afgemeld. Een code werkt voor één toestel.')),
				card('Gegevens', null, h('dl', { class: 'ttc-facts' }, [['E-mailadres', r.data.email], ['Gsm', r.data.phone], ['Toegang tot en met', r.data.until && DATE(r.data.until)], ['Nota', r.data.note]].filter((x) => x[1]).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b)))))]
		},
	}
	return { views: { account: view } }
}
