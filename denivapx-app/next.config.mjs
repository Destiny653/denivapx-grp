/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  serverExternalPackages: ['sharp'],
  allowedDevOrigins: [
    '127.0.0.1',
    'localhost',
    '*.run.app',
  ],
}

export default nextConfig
