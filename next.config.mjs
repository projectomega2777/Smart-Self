/** @type {import('next').NextConfig} */
const isStaticExport = process.env.STATIC_EXPORT === 'true' || process.env.BUILD_TARGET === 'android';

const nextConfig = {
  reactStrictMode: true,
  swcMinify: true,
  ...(isStaticExport
    ? {
        output: 'export',
        images: {
          unoptimized: true,
        },
      }
    : {}),
};

export default nextConfig;

