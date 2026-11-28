/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  serverExternalPackages: ['pg'],
  // A plan import sends up to 2,000 tasks in one request.
  experimental: { serverActions: { bodySizeLimit: '8mb' } },
};
export default nextConfig;
