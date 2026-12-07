/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  swcMinify: true,
  // Deploy full Next.js (including /api/scan) on Vercel; keep static export for Android & Desktop.
  output: process.env.VERCEL === '1' && process.env.BUILD_TARGET !== 'android' ? undefined : 'export',
  images: {
    unoptimized: true,
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
};

export default nextConfig;
