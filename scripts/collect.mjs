import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OWNER = process.env.OWNER ?? 'techmefr'
const DAY = 86_400_000
const STALE_DAYS = 180
const DEAD_DAYS = 365
const RED_CI_DAYS = 14
const DEPENDABOT_BACKLOG = 3

const gh = (path, ...args) =>
  JSON.parse(execFileSync('gh', ['api', path, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))

const tryGh = (path, ...args) => {
  try {
    return gh(path, ...args)
  } catch {
    return null
  }
}

const daysSince = (iso, now) => Math.floor((now - Date.parse(iso)) / DAY)

const ciState = (repo) => {
  const data = tryGh(`repos/${OWNER}/${repo.name}/actions/runs?branch=${repo.default_branch}&per_page=30&status=completed`)
  const runs = (data?.workflow_runs ?? []).filter((run) => run.event !== 'dynamic' && run.name !== 'Dependabot Updates')
  if (runs.length === 0) return { state: 'none', since: null }
  if (runs[0].conclusion === 'success') return { state: 'success', since: runs[0].created_at }
  const streak = []
  for (const run of runs) {
    if (run.conclusion === 'success') break
    streak.push(run)
  }
  return { state: 'failure', since: streak.at(-1).created_at }
}

const dependabotPrs = (repo) => {
  const pulls = tryGh(`repos/${OWNER}/${repo.name}/pulls?state=open&per_page=100`) ?? []
  return pulls.filter((pull) => pull.user?.login === 'dependabot[bot]').length
}

const alertCounts = (repo) => {
  const alerts = tryGh(`repos/${OWNER}/${repo.name}/dependabot/alerts?state=open&per_page=100`)
  if (alerts === null) return { enabled: false, critical: 0, high: 0, medium: 0, low: 0 }
  const counts = { enabled: true, critical: 0, high: 0, medium: 0, low: 0 }
  for (const alert of alerts) counts[alert.security_advisory.severity] += 1
  return counts
}

const acceptedAlerts = (repo) => {
  const alerts = tryGh(`repos/${OWNER}/${repo.name}/dependabot/alerts?state=dismissed&per_page=100`) ?? []
  const accepted = new Map()
  for (const alert of alerts) {
    if (alert.dismissed_reason === 'inaccurate') continue
    const id = alert.security_advisory.ghsa_id
    const fix = alert.security_vulnerability.first_patched_version?.identifier ?? null
    accepted.set(`${id} ${alert.security_vulnerability.package.name}`, { id, severity: alert.security_advisory.severity, fix })
  }
  return [...accepted.values()]
}

const suggest = (entry, now) => {
  const reasons = []
  const idleDays = daysSince(entry.pushedAt, now)
  const redDays = entry.ci.state === 'failure' ? daysSince(entry.ci.since, now) : 0
  if (entry.archived) return { verdict: 'archive', reasons: ['archived'] }
  if (idleDays > DEAD_DAYS) return { verdict: 'archive', reasons: ['idle_year'] }
  if (idleDays > STALE_DAYS) reasons.push('idle_stale')
  if (entry.ci.state === 'failure') reasons.push('ci_red')
  if (entry.ci.state === 'none') reasons.push('no_ci')
  if (entry.alerts.critical + entry.alerts.high > 0) reasons.push('alerts_severe')
  else if (entry.alerts.medium + entry.alerts.low > 0) reasons.push('alerts_open')
  if (entry.dependabotPrs > DEPENDABOT_BACKLOG) reasons.push('dependabot_backlog')
  if (entry.accepted.some((alert) => alert.fix !== null)) reasons.push('accepted_fix')
  if (entry.accepted.some((alert) => alert.fix === null)) reasons.push('alerts_accepted')
  if (idleDays > STALE_DAYS && (entry.ci.state !== 'success')) return { verdict: 'rebuild', reasons }
  const needsCare = redDays > RED_CI_DAYS || reasons.includes('alerts_severe') || reasons.includes('dependabot_backlog') || reasons.includes('accepted_fix')
  if (needsCare || entry.ci.state === 'failure' || reasons.includes('alerts_open')) return { verdict: 'maintain', reasons }
  if (entry.accepted.length > 0) return { verdict: 'watch', reasons }
  if (idleDays > STALE_DAYS) return { verdict: 'dormant', reasons }
  return { verdict: 'active', reasons }
}

const overridesPath = resolve(root, 'data/verdicts.json')
const overrides = existsSync(overridesPath) ? JSON.parse(readFileSync(overridesPath, 'utf8')) : {}

const now = Date.now()
const listed = execFileSync('gh', ['api', `users/${OWNER}/repos?type=owner&per_page=100`, '--paginate', '--jq', '.[]|@json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
const repos = listed
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter((repo) => !repo.fork && !repo.private)

const entries = repos.map((repo) => {
  process.stderr.write(`${repo.name}\n`)
  const entry = {
    name: repo.name,
    url: repo.html_url,
    description: repo.description ?? '',
    language: repo.language ?? '',
    pushedAt: repo.pushed_at,
    archived: repo.archived,
    stars: repo.stargazers_count,
    openIssues: repo.open_issues_count,
    pages: repo.has_pages,
    ci: ciState(repo),
    dependabotPrs: dependabotPrs(repo),
    alerts: alertCounts(repo),
    accepted: acceptedAlerts(repo),
  }
  const { verdict, reasons } = suggest(entry, now)
  const manual = overrides[repo.name]
  return { ...entry, suggested: verdict, reasons, verdict: manual?.verdict ?? verdict, note: manual?.note ?? '' }
})

entries.sort((a, b) => Date.parse(b.pushedAt) - Date.parse(a.pushedAt))

mkdirSync(resolve(root, 'site'), { recursive: true })
writeFileSync(
  resolve(root, 'site/data.json'),
  `${JSON.stringify({ owner: OWNER, generatedAt: new Date(now).toISOString(), repos: entries }, null, 2)}\n`,
)
process.stderr.write(`${entries.length} repos\n`)
