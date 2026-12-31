import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  turbopack: {},
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      sharp$: false,
      "onnxruntime-node$": false,
    };
    return config;
  },
  serverExternalPackages: ["onnxruntime-node"],
  // Vercel runs glibc Linux: sharp's musl and wasm builds are never loaded but were traced into
  // the functions that import @huggingface/transformers (which loads sharp, so glibc stays).
  outputFileTracingExcludes: {
    "*": [
      "../node_modules/@img/sharp-libvips-linuxmusl-*/**",
      "../node_modules/@img/sharp-linuxmusl-*/**",
      "../node_modules/@img/sharp-wasm32/**",
      "node_modules/@img/sharp-libvips-linuxmusl-*/**",
      "node_modules/@img/sharp-linuxmusl-*/**",
      "node_modules/@img/sharp-wasm32/**",
    ],
  },
  async headers() {
    // These pages approve something with one press: they must never render inside another site (RFC 8628 §5.4).
    return ["/connect", "/approve/:path*"].map((source) => (
      {
        source,
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          // same-origin, not no-referrer: the code in the URL still never reaches another
          // site, and the page's own Approve POST keeps a real Origin (no-referrer sends "null").
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      }
    ));
  },
};

export default withSentryConfig(nextConfig, {
  silent: true,
  widenClientFileUpload: true,
});
