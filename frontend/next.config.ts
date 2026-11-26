import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: "/rooms", destination: "/settings/rooms", permanent: false },
    ];
  },
};

export default nextConfig;
