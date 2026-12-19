import type { NextConfig } from "next";
import { frameAncestors } from "./src/lib/embed";

const nextConfig: NextConfig = {
  // React Compiler: auto-memoizes components/hooks so re-renders stay cheap
  // across the ~70 client components, without hand-written useMemo/useCallback.
  // It bails out per-component on anything it can't safely compile, so it never
  // changes behaviour — only removes wasted renders. The codebase already
  // follows the react-compiler ESLint rules, so it compiles cleanly.
  reactCompiler: true,

  // Next 16.5 would write an AGENTS.md into every user's clone on each start; the repo root has its own.
  agentRules: false,

  // Lets a second dev server run against this same checkout without the two
  // clobbering each other's build output (used to capture manual screenshots
  // from a sandboxed instance). Unset = normal `.next`.
  distDir: process.env.NEXT_DIST_DIR || ".next",

  // Tree-shake barrel imports from framer-motion (lucide-react is already in
  // Next's default list). Keeps the per-page JS shipped to the browser smaller.
  experimental: {
    optimizePackageImports: ["framer-motion"],
    // Dev only: Next's debug channel reloads the page when it thinks the HTML came from the cache
    // (navigation transferSize 0). Firefox reports 0 inside Film Studio's cross-origin frame on every
    // load, so the frame reloaded every ~0.4 s (white flicker, no film:'ready'). Off until Next fixes it.
    reactDebugChannel: false,
    agentUpgrade: false, // the other half of agentRules above
  },

  // Only Raccoon itself and Raccoon Film Studio may show Raccoon in a frame (Film Studio's embed mode, lib/embed.ts).
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "Content-Security-Policy", value: frameAncestors(process.env.RACCOON_FILM_STUDIO_ORIGIN) }] }];
  },
};

export default nextConfig;
