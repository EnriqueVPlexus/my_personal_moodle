// `npm audit --omit=dev --audit-level=high`, ignoring a short list of packages.
//
// tar: only sqlite3 (and its node-gyp fallback) uses it, to unpack trusted
// archives (Node headers, sqlite3's bundled source) when no prebuilt binary
// exists. Every tar 7.x is flagged and tar 8 breaks node-gyp 12/13
// ("extract needs input or file"), so it cannot be overridden yet.
// Remove it from IGNORED once sqlite3/node-gyp accept tar >= 8.0.2.
import { execSync } from 'node:child_process'

const IGNORED = new Set(['tar'])
const FAIL_ON = new Set(['high', 'critical'])

let raw
try {
  raw = execSync('npm audit --omit=dev --json', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
} catch (err) {
  // npm audit exits 1 when it finds anything; the JSON is still on stdout.
  raw = err.stdout
}

if (!raw || typeof raw !== 'string') {
  console.error('ERROR: npm audit did not produce JSON output.')
  process.exit(1)
}

let report
try {
  report = JSON.parse(raw)
} catch (err) {
  console.error(`ERROR: Failed to parse npm audit JSON output: ${err.message}`)
  process.exit(1)
}

if (report.error || !report.vulnerabilities || typeof report.vulnerabilities !== 'object') {
  const detail = report.error?.summary || report.error?.code || 'missing vulnerabilities field'
  console.error(`ERROR: npm audit did not return a valid vulnerability report (${detail}).`)
  process.exit(1)
}

const { vulnerabilities } = report
const ignoredOnly = (v) => v.via.every((via) => IGNORED.has(typeof via === 'string' ? via : via.name))

const failing = Object.values(vulnerabilities).filter(
  (v) => FAIL_ON.has(v.severity) && !IGNORED.has(v.name) && !ignoredOnly(v),
)
const ignored = Object.values(vulnerabilities).filter((v) => IGNORED.has(v.name) || ignoredOnly(v))

for (const v of ignored) console.log(`ignored: ${v.name} (${v.severity})`)
for (const v of failing) console.error(`FAIL: ${v.name} (${v.severity}) ${v.range}`)

if (failing.length > 0) {
  console.error(`\n${failing.length} high/critical production vulnerabilities. Run \`npm audit --omit=dev\` for details.`)
  process.exit(1)
}
console.log('No high/critical production vulnerabilities (outside the ignored list).')
