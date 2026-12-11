const BASE_SECURITY_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' }
]

function buildSecurityHeaders() {
  const isProd = process.env.NODE_ENV === 'production'
  const cookieSecureDisabled = (process.env.COOKIE_SECURE || '').trim().toLowerCase() === 'false'

  const scriptSrc = isProd
    ? "script-src 'self' 'unsafe-inline'"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
  const connectSrc = isProd
    ? "connect-src 'self'"
    : "connect-src 'self' ws: wss:"

  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    scriptSrc,
    connectSrc
  ].join('; ')

  const headers = [
    ...BASE_SECURITY_HEADERS,
    { key: 'Content-Security-Policy', value: csp }
  ]

  if (isProd && !cookieSecureDisabled) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains'
    })
  }

  return headers
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Self-contained server bundle for the Docker image (see Dockerfile).
  output: 'standalone',
  // package.json is the single source of truth for the app version. Only the
  // version string is inlined into the client bundle, not the whole file.
  env: {
    NEXT_PUBLIC_APP_VERSION: require('./package.json').version
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: buildSecurityHeaders()
      }
    ]
  }
}

module.exports = nextConfig
