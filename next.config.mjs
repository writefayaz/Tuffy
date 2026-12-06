/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  serverExternalPackages: ['pg'],
  // A plan import sends up to 2,000 tasks in one request.
  experimental: { serverActions: { bodySizeLimit: '8mb' } },
  // Do not announce the framework in every response.
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Tuffy may not be shown inside a frame on another site (clickjacking).
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
          // The browser must use the content type the server states, never guess one.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Other sites learn only that a visitor came from Tuffy, not which page.
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        ],
      },
    ];
  },
};
export default nextConfig;
