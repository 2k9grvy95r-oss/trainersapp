/* The board: who trains without an account of Nextcloud, for which groups, and the code to get in. See Coach.php. */
window.ttcTrainers = (k) => {
	'use strict'
	const { h, api, btn, ask, editor, by, today, show, card, send } = k
	const DATE = (d) => show({ type: 'date' }, d), on = (ms) => DATE(new Date(ms).toISOString().slice(0, 10))
	const mine = (p, r) => { const ids = (p.children.account_group?.records || []).filter((x) => x.data.account === r.id).map((x) => x.data.group); return p.coach.groups.filter((g) => ids.includes(g.id)) }
	const names = (p, r) => mine(p, r).map((g) => g.name).join(', ')
	const allowed = (r) => r.data.active && (!r.data.until || r.data.until >= today())
	const state = (p, r) => { const d = p.coach.door[r.id]; return !allowed(r) ? [$t('Geen toegang'), 'bad'] : d?.devices ? [d.devices === 1 ? $t('Aangemeld') : $t`${d.devices} toestellen`, 'ok'] : d?.code_until ? [$t('Code gegeven'), 'wait'] : [$t('Nog geen code'), ''] }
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
		new: (p, refresh) => editor(p, null, refresh, { title: $t('Nieuwe trainer') }),
		columns: (p) => [[$t('Naam'), (r) => r.data.name], [$t('Groepen'), (r) => names(p, r) || $t('Nog geen')], [$t('Toegang'), (r) => tag(p, r)]],
		note: $t('Een trainer in deze lijst heeft geen account van Nextcloud nodig. Hij meldt zich op zijn gsm aan met een code, in dezelfde app als de leden, en ziet alleen de namen en de aanwezigheden van zijn eigen groepen. Wie wel een account van Nextcloud heeft en daar bij een groep met toegang tot Trainingen zit, ziet alle groepen.'),
		page: (p, r, refresh) => {
			const d = p.coach.door[r.id], list = mine(p, r)
			return [
				card($t('Groepen'), p.write && btn(list.length ? $t('Groepen wijzigen') : $t('Groepen kiezen'), async () => groups(p, r, refresh), list.length ? '' : 'primary'), list.length ? h('ul', { class: 'ttc-list' }, list.map((g) => h('li', {}, g.name))) : h('p', {}, $t('Nog geen groepen. De trainer ziet dan niemand.'))),
				card($t('Toegang'), p.write && h('div', { class: 'ttc-row' }, allowed(r) && btn(d ? $t('Nieuwe code') : $t('Code maken'), async () => code(p, r, refresh), d || !list.length ? '' : 'primary'), d && btn($t('Intrekken'), async () => ask($t('Toegang intrekken?'), h('p', {}, $t`Alle toestellen van ${r.data.name} worden afgemeld en de code werkt niet meer.`), [[$t('Intrekken'), async () => { await api('POST', `trainer/${r.id}/close`); await refresh() }, 'error']]))),
					h('p', {}, tag(p, r), ' ', d?.devices ? $t`Laatst gebruikt op ${on(d.seen_at)}.` : d?.code_until ? $t`De code werkt tot ${on(d.code_until)}.` : ''),
					h('p', {}, $t`Ziet van zijn spelers de naam en de aanwezigheden${r.data.contact ? $t(', en het telefoonnummer (van een minderjarige dat van de ouders)') : ''}. Geen ploegen, opstellingen, blessures, evaluaties, lidgeld of andere gegevens.`),
					note($t('Wie een maand of twee niets doet, wordt vanzelf afgemeld. Een code werkt voor één toestel.'))),
				card($t('Gegevens'), null, h('dl', { class: 'ttc-facts' }, [[$t('E-mailadres'), r.data.email], [$t('Gsm'), r.data.phone], [$t('Toegang tot en met'), r.data.until && DATE(r.data.until)], [$t('Nota'), r.data.note]].filter((x) => x[1]).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b)))))]
		},
	}
	return { views: { account: view } }
}
