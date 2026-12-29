const VERDICTS = ['active', 'maintain', 'rebuild', 'dormant', 'archive']
const DAY = 86_400_000

const messages = {
  fr: {
    title: 'Repo Watch',
    skip: 'Aller au tableau',
    language: 'Langue',
    summary: 'Synthèse',
    search: 'Rechercher',
    filters: 'Filtres',
    verdictFilter: 'Verdict',
    all: 'Tous',
    caption: 'Dépôts publics et leur état de santé',
    empty: 'Aucun dépôt ne correspond.',
    legendTitle: 'Comment le verdict est calculé',
    generated: 'Données du {date}, {count} dépôts publics',
    columns: { name: 'Dépôt', verdict: 'Verdict', pushedAt: 'Dernier commit', ci: 'CI', dependabotPrs: 'PR Dependabot', alerts: 'Alertes' },
    verdicts: { active: 'Actif', maintain: 'À entretenir', rebuild: 'À refaire', dormant: 'Dormant', archive: 'À archiver' },
    legend: {
      active: 'Commit récent, CI verte ou absente, aucune alerte.',
      maintain: 'CI rouge, alertes de sécurité ou plus de 3 PR Dependabot en attente.',
      rebuild: 'Aucun commit depuis 6 mois et CI rouge ou absente.',
      dormant: 'Aucun commit depuis 6 mois mais CI verte, rien d’urgent.',
      archive: 'Déjà archivé, ou aucun commit depuis un an.',
    },
    ci: { success: 'Verte', failure: 'Rouge depuis {days} j', none: 'Aucune' },
    alerts: { disabled: 'Désactivées', none: 'Aucune' },
    severity: { critical: 'critique', high: 'haute', medium: 'moyenne', low: 'basse' },
    ago: { today: 'aujourd’hui', days: 'il y a {days} j', months: 'il y a {months} mois', years: 'il y a {years} an(s)' },
    reasons: {
      archived: 'Dépôt archivé',
      idle_year: 'Aucun commit depuis un an',
      idle_stale: 'Aucun commit depuis 6 mois',
      ci_red: 'CI rouge',
      no_ci: 'Pas de CI',
      alerts_severe: 'Alerte haute ou critique',
      alerts_open: 'Alerte de sécurité ouverte',
      dependabot_backlog: 'PR Dependabot en retard',
    },
  },
  en: {
    title: 'Repo Watch',
    skip: 'Skip to the table',
    language: 'Language',
    summary: 'Summary',
    search: 'Search',
    filters: 'Filters',
    verdictFilter: 'Verdict',
    all: 'All',
    caption: 'Public repositories and their health',
    empty: 'No repository matches.',
    legendTitle: 'How the verdict is computed',
    generated: 'Data from {date}, {count} public repositories',
    columns: { name: 'Repository', verdict: 'Verdict', pushedAt: 'Last commit', ci: 'CI', dependabotPrs: 'Dependabot PRs', alerts: 'Alerts' },
    verdicts: { active: 'Active', maintain: 'Maintain', rebuild: 'Rebuild', dormant: 'Dormant', archive: 'Archive' },
    legend: {
      active: 'Recent commit, CI green or missing, no alert.',
      maintain: 'CI red, security alerts or more than 3 pending Dependabot PRs.',
      rebuild: 'No commit for 6 months and CI red or missing.',
      dormant: 'No commit for 6 months but CI green, nothing urgent.',
      archive: 'Already archived, or no commit for a year.',
    },
    ci: { success: 'Green', failure: 'Red for {days} d', none: 'None' },
    alerts: { disabled: 'Disabled', none: 'None' },
    severity: { critical: 'critical', high: 'high', medium: 'medium', low: 'low' },
    ago: { today: 'today', days: '{days} d ago', months: '{months} mo ago', years: '{years} y ago' },
    reasons: {
      archived: 'Archived repository',
      idle_year: 'No commit for a year',
      idle_stale: 'No commit for 6 months',
      ci_red: 'CI red',
      no_ci: 'No CI',
      alerts_severe: 'High or critical alert',
      alerts_open: 'Open security alert',
      dependabot_backlog: 'Dependabot backlog',
    },
  },
}

const state = {
  data: null,
  lang: new URLSearchParams(location.search).get('lang') ?? (navigator.language.startsWith('fr') ? 'fr' : 'en'),
  verdict: 'all',
  query: '',
  sortKey: 'pushedAt',
  sortDir: 'descending',
}

const t = (path, values = {}) => {
  const text = path.split('.').reduce((node, key) => node?.[key], messages[state.lang])
  return Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), text ?? path)
}

const daysSince = (iso) => Math.floor((Date.now() - Date.parse(iso)) / DAY)

const ago = (iso) => {
  const days = daysSince(iso)
  if (days < 1) return t('ago.today')
  if (days < 60) return t('ago.days', { days })
  if (days < 730) return t('ago.months', { months: Math.floor(days / 30) })
  return t('ago.years', { years: Math.floor(days / 365) })
}

const element = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

const ciText = (repo) => (repo.ci.state === 'failure' ? t('ci.failure', { days: daysSince(repo.ci.since) }) : t(`ci.${repo.ci.state}`))

const alertsText = (repo) => {
  if (!repo.alerts.enabled) return t('alerts.disabled')
  const parts = ['critical', 'high', 'medium', 'low'].filter((level) => repo.alerts[level] > 0).map((level) => `${repo.alerts[level]} ${t(`severity.${level}`)}`)
  return parts.length === 0 ? t('alerts.none') : parts.join(', ')
}

const alertWeight = (repo) => repo.alerts.critical * 1000 + repo.alerts.high * 100 + repo.alerts.medium * 10 + repo.alerts.low

const sorters = {
  name: (a, b) => a.name.localeCompare(b.name),
  verdict: (a, b) => VERDICTS.indexOf(a.verdict) - VERDICTS.indexOf(b.verdict),
  pushedAt: (a, b) => Date.parse(a.pushedAt) - Date.parse(b.pushedAt),
  ci: (a, b) => a.ci.state.localeCompare(b.ci.state),
  dependabotPrs: (a, b) => a.dependabotPrs - b.dependabotPrs,
  alerts: (a, b) => alertWeight(a) - alertWeight(b),
}

const visibleRepos = () => {
  const query = state.query.trim().toLowerCase()
  const filtered = state.data.repos.filter(
    (repo) =>
      (state.verdict === 'all' || repo.verdict === state.verdict) &&
      (query === '' || `${repo.name} ${repo.description} ${repo.language}`.toLowerCase().includes(query)),
  )
  const direction = state.sortDir === 'ascending' ? 1 : -1
  return filtered.sort((a, b) => sorters[state.sortKey](a, b) * direction)
}

const renderStatic = () => {
  document.documentElement.lang = state.lang
  document.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = t(node.dataset.i18n)
  })
  document.querySelectorAll('[data-i18n-label]').forEach((node) => {
    node.setAttribute('aria-label', t(node.dataset.i18nLabel))
  })
  document.title = t('title')
  const date = new Intl.DateTimeFormat(state.lang, { dateStyle: 'long', timeStyle: 'short' }).format(new Date(state.data.generatedAt))
  document.getElementById('generated').textContent = t('generated', { date, count: state.data.repos.length })
  document.getElementById('legend').replaceChildren(
    ...VERDICTS.map((verdict) => element('li', {}, element('strong', { textContent: t(`verdicts.${verdict}`) }), ` — ${t(`legend.${verdict}`)}`)),
  )
}

const renderCards = () => {
  const cards = VERDICTS.map((verdict) => {
    const count = state.data.repos.filter((repo) => repo.verdict === verdict).length
    return element('li', { className: `card v-${verdict}` }, element('strong', { textContent: String(count) }), t(`verdicts.${verdict}`))
  })
  document.getElementById('cards').replaceChildren(...cards)
}

const renderChips = () => {
  const title = document.getElementById('chips-title')
  const chips = ['all', ...VERDICTS].map((verdict) => {
    const label = verdict === 'all' ? t('all') : t(`verdicts.${verdict}`)
    const chip = element('button', { type: 'button', className: 'chip', textContent: label })
    chip.setAttribute('aria-pressed', String(state.verdict === verdict))
    chip.addEventListener('click', () => {
      state.verdict = verdict
      renderChips()
      renderRows()
    })
    return chip
  })
  document.getElementById('chips').replaceChildren(title, ...chips)
}

const renderHead = () => {
  const cells = Object.keys(sorters).map((key) => {
    const th = element('th', { scope: 'col', role: 'columnheader' })
    th.setAttribute('aria-sort', state.sortKey === key ? state.sortDir : 'none')
    const button = element('button', { type: 'button', textContent: t(`columns.${key}`) })
    button.addEventListener('click', () => {
      state.sortDir = state.sortKey === key && state.sortDir === 'ascending' ? 'descending' : 'ascending'
      state.sortKey = key
      renderHead()
      renderRows()
    })
    th.append(button)
    return th
  })
  document.getElementById('head').replaceChildren(...cells)
}

const valueCell = (column, text) => {
  const cell = element('td', { role: 'cell', textContent: text })
  cell.dataset.label = t(`columns.${column}`)
  return cell
}

const renderRow = (repo) => {
  const nameCell = element('td', { role: 'cell' }, element('a', { href: repo.url, textContent: repo.name, rel: 'noopener' }))
  if (repo.description) nameCell.append(element('span', { className: 'desc', textContent: repo.description }))
  if (repo.note) nameCell.append(element('span', { className: 'desc', textContent: repo.note }))

  const verdictCell = element('td', { role: 'cell' }, element('span', { className: `badge v-${repo.verdict}`, textContent: t(`verdicts.${repo.verdict}`) }))
  if (repo.reasons.length > 0) {
    verdictCell.append(element('ul', { className: 'reasons' }, ...repo.reasons.map((reason) => element('li', { textContent: t(`reasons.${reason}`) }))))
  }

  return element(
    'tr',
    { role: 'row' },
    nameCell,
    verdictCell,
    valueCell('pushedAt', ago(repo.pushedAt)),
    valueCell('ci', ciText(repo)),
    valueCell('dependabotPrs', String(repo.dependabotPrs)),
    valueCell('alerts', alertsText(repo)),
  )
}

const renderRows = () => {
  const repos = visibleRepos()
  document.getElementById('rows').replaceChildren(...repos.map(renderRow))
  document.getElementById('empty').hidden = repos.length > 0
}

const renderAll = () => {
  renderStatic()
  renderCards()
  renderChips()
  renderHead()
  renderRows()
}

const init = async () => {
  state.data = await (await fetch('data.json')).json()
  const select = document.getElementById('lang')
  select.value = state.lang
  select.addEventListener('change', () => {
    state.lang = select.value
    renderAll()
  })
  document.getElementById('search').addEventListener('input', (event) => {
    state.query = event.target.value
    renderRows()
  })
  renderAll()
}

init()
