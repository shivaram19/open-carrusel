// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Standalone output: one self-contained server.js for the Docker image
  // (public/ and .next/static are copied in by the Dockerfile).
  output: "standalone",
  // The parent repo has its own package-lock.json, so Turbopack misdetects
  // the workspace root and nested [id] dynamic API routes 404 in dev.
  // Pin the root to this app directory (see turbopack.md "Root directory").
  turbopack: {
    root: __dirname,
  },
  serverExternalPackages: ["sharp", "archiver", "puppeteer"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: blob: https:",
              "frame-src 'self' blob:",
              "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
