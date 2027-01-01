/* The board: who trains without an account of Nextcloud, for which groups, and the code to get in. See Coach.php. */
window.ttcTrainers = (k) => {
	'use strict'
	const { start, go, choose, h, api, btn, ask, editor, by, today, show, card, send } = k
	const DATE = (d) => show({ type: 'date' }, d), on = (ms) => DATE(new Date(ms).toISOString().slice(0, 10))
	const mine = (p, r) => { const ids = (p.children.account_group?.records || []).filter((x) => x.data.account === r.id).map((x) => x.data.group); return p.coach.groups.filter((g) => ids.includes(g.id)) }
	const names = (p, r) => mine(p, r).map((g) => g.name).join(', ')
	const allowed = (r) => r.data.active && (!r.data.until || r.data.until >= today())
	const state = (p, r) => { const d = p.coach.door[r.id], m = p.coach.members[r.id]; return !allowed(r) ? [$t('Geen toegang'), 'bad'] : m?.in ? [$t('Aangemeld als lid'), 'ok'] : d?.devices ? [d.devices === 1 ? $t('Aangemeld') : $t`${d.devices} toestellen`, 'ok'] : d?.code_until ? [$t('Code gegeven'), 'wait'] : [$t('Nog geen code'), ''] }
	/** A member who trains: with the name and address the club has, and without a code when they are in as a member. */
	const add = async (member) => { const { id } = await api('POST', 'trainer', { member }); go('account/' + id) }
	const mayAdd = () => ['account', 'player'].every((x) => start().parts.some((p) => p.part === x && (x === 'player' || p.level === 'write')))
	const make = async (p, refresh) => {
		const other = async () => editor(p, null, refresh, { title: $t('Nieuwe trainer') })
		if (!mayAdd()) return other()
		const there = new Set(Object.values(p.coach.members).map((m) => m.id)), all = (await api('GET', 'part/player')).records.filter((m) => m.data.active && !there.has(m.id))
		const pick = choose(all.map((m) => [m.id, `${m.data.last_name} ${m.data.first_name}`]).sort((a, b) => a[1].localeCompare(b[1], 'nl')))
		ask($t('Trainer toevoegen'), [h('label', {}, $t('Welk lid geeft training?'), pick), note($t('Club neemt de naam, het e-mailadres en de gsm over van de ledenkaart.'))],
			[[$t('Toevoegen'), async () => { if (!pick.value) throw new Error($t('Kies een lid.')); await add(pick.value) }, 'primary'], [$t('Iemand van buiten de club'), other]])
	}
	const tag = (p, r) => { const [t, c] = state(p, r); return h('span', { class: 'ttc-tag ' + c }, t) }
	const note = (...x) => h('p', { class: 'ttc-muted ttc-small' }, x)
	const groups = (p, r, refresh) => {
		const has = new Set(mine(p, r).map((g) => g.id)), boxes = p.coach.groups.map((g) => [g.id, h('input', { type: 'checkbox', checked: has.has(g.id) }), g.name])
		ask($t`Groepen van ${r.data.name}`, boxes.length ? [boxes.map(([, b, n]) => h('label', { class: 'inline' }, b, n)), note($t('De trainer ziet alleen de spelers van deze groepen.'))] : h('p', {}, $t('Maak eerst een groep bij Trainingen.')),
			boxes.length ? [[$t('Bewaren'), async () => { await api('POST', `trainer/${r.id}/groups`, { groups: boxes.filter(([, b]) => b.checked).map(([id]) => id) }); await refresh() }, 'primary']] : [])
	}
	const code = async (p, r, refresh) => {
		const c = await api('POST', `trainer/${r.id}/code`), url = `${c.url}#code=${c.code}`
		await refresh()
		send($t`Code voor ${r.data.name}`, url, $t('Je code als trainer'), $t`Dag ${r.data.name.split(' ')[0]}\n\nMet deze link open je de app van de club als trainer:\n${url}\n\nVraagt de app je code? Die is ${c.code}. Ze werkt 7 dagen, op één toestel. Geef ze aan niemand door, want je ziet er namen van spelers.`, r.data)
	}
	const view = {
		add: $t('Trainer toevoegen'), open: 'page', title: (r) => r.data.name, sort: by((r) => !allowed(r), (r) => r.data.name),
		new: make,
		columns: (p) => [[$t('Naam'), (r) => r.data.name], [$t('Groepen'), (r) => names(p, r) || $t('Nog geen')], [$t('Toegang'), (r) => tag(p, r)]],
		note: $t('Een trainer in deze lijst heeft geen account van Nextcloud nodig. Hij meldt zich op zijn gsm aan met een code, in dezelfde app als de leden, en ziet alleen de namen en de aanwezigheden van zijn eigen groepen. Wie wel een account van Nextcloud heeft en daar bij een groep met toegang tot Trainingen zit, ziet alle groepen.'),
		page: (p, r, refresh) => {
			const d = p.coach.door[r.id], list = mine(p, r), m = p.coach.members[r.id]
			return [
				card($t('Groepen'), p.write && btn(list.length ? $t('Groepen wijzigen') : $t('Groepen kiezen'), async () => groups(p, r, refresh), list.length ? '' : 'primary'), list.length ? h('ul', { class: 'ttc-list' }, list.map((g) => h('li', {}, g.name))) : h('p', {}, $t('Nog geen groepen. De trainer ziet dan niemand.'))),
				card($t('Toegang'), p.write && h('div', { class: 'ttc-row' }, allowed(r) && btn(d ? $t('Nieuwe code') : $t('Code maken'), async () => code(p, r, refresh), d || m?.in || !list.length ? '' : 'primary'), (d || m) && btn($t('Intrekken'), async () => ask($t('Toegang intrekken?'), h('p', {}, $t`Alle toestellen van ${r.data.name} worden afgemeld en de code werkt niet meer.`), [[$t('Intrekken'), async () => { await api('POST', `trainer/${r.id}/close`); await refresh() }, 'error']]))),
					h('p', {}, tag(p, r), ' ', d?.devices ? $t`Laatst gebruikt op ${on(d.seen_at)}.` : d?.code_until ? $t`De code werkt tot ${on(d.code_until)}.` : ''),
					m && allowed(r) && h('p', {}, m.in ? $t('Dit is ook een lid. In de app staat bovenaan de knop Trainer, zonder aparte code.') : p.coach.open ? $t('Dit is ook een lid. Na het aanmelden als lid staat in de app bovenaan de knop Trainer. Een aparte code is niet nodig.') : $t('Dit is ook een lid, maar de toegang voor leden staat uit. Maak dus een code.')),
					h('p', {}, $t`Ziet van zijn spelers de naam en de aanwezigheden${r.data.contact ? $t(', en het telefoonnummer (van een minderjarige dat van de ouders)') : ''}. Geen ploegen, opstellingen, blessures, evaluaties, lidgeld of andere gegevens.`),
					note($t('Wie een maand of twee niets doet, wordt vanzelf afgemeld. Een code werkt voor één toestel.'))),
				card($t('Gegevens'), null, h('dl', { class: 'ttc-facts' }, [[$t('E-mailadres'), r.data.email], [$t('Gsm'), r.data.phone], [$t('Toegang tot en met'), r.data.until && DATE(r.data.until)], [$t('Nota'), r.data.note]].filter((x) => x[1]).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b)))))]
		},
	}
	return { views: { account: view }, add, mayAdd }
}
