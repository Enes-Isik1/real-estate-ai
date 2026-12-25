import * as Sentry from "@sentry/nextjs";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  swcMinify: true,
  experimental: {
    serverActions: {
      bodySizeLimit: "20mb",
    },
    serverComponentsExternalPackages: ["pdfkit"],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-XSS-Protection", value: "1; mode=block" },
        ],
      },
    ];
  },
};

const withSentryConfig =
  Sentry.withSentryConfig ||
  Sentry.default?.withSentryConfig ||
  ((config) => config);

export default withSentryConfig(nextConfig, {
  org: "agencyx-9q",
  project: "javascript-nextjs",
  silent: !process.env.CI,
  widenClientFileUpload: true,
  tunnelRoute: "/monitoring",
  webpack: (config, { isServer }) => {
    config.externals = config.externals || [];
    if (Array.isArray(config.externals)) {
      config.externals.push({
        "@apm-js-collab/tracing-hooks": "commonjs @apm-js-collab/tracing-hooks",
      });
      if (isServer) {
        config.externals.push("pdfkit");
      }
    }
    return config;
  },
});
