import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Local tool with dynamic, file-backed route handlers (runtime = "nodejs"); no Cache Components.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
