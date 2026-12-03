import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Finished media lives in .data/downloads at runtime. Keep it out of the
  // output file bundle so the build doesn't try to trace or ship it.
  outputFileTracingExcludes: {
    "*": [".data/**", "bin/**"],
  },
};

export default nextConfig;
