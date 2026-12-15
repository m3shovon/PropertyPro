import type { NextConfig } from "next";
import { getRemoteImagePatterns } from "./src/lib/remote-image-domains";

const rawBuildId =
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  process.env.CF_PAGES_COMMIT_SHA ||
  process.env.NEXT_PUBLIC_APP_BUILD_ID ||
  Date.now().toString();
const appBuildId = rawBuildId.replace(/[^a-zA-Z0-9-_]/g, "") || "dev";

const nextConfig: NextConfig = {
  reactCompiler: true,
  env: {
    NEXT_PUBLIC_APP_BUILD_ID: appBuildId,
  },

  images: {
    // Single source of truth for which hosts next/image may optimise. The
    // storage backend is chosen at runtime (Settings → Storage), so every
    // supported provider's hostnames are whitelisted here, plus any custom
    // CDN / MinIO host named by STORAGE_PUBLIC_URL / STORAGE_ENDPOINT.
    remotePatterns: getRemoteImagePatterns(),
  },
  transpilePackages: ["@radix-ui/react-label", "@radix-ui/react-primitive"],

  // The public browse section moved from /listings to /properties so the URL
  // matches what the site now calls it everywhere else. Permanent so any
  // shared or indexed link lands in the right place.
  async redirects() {
    return [
      { source: "/listings", destination: "/properties", permanent: true },
      {
        source: "/listings/:path*",
        destination: "/properties/:path*",
        permanent: true,
      },
    ];
  },

  generateBuildId: async () => appBuildId,
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
