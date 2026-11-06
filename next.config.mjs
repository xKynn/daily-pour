/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: "export",
  // box2d-wasm ships Emscripten glue with Node-only require("fs"/"path")
  // fallbacks; stub them out of the client bundle (browser never hits that branch).
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = { ...config.resolve.fallback, fs: false, path: false };
    }
    return config;
  }
};

export default nextConfig;
