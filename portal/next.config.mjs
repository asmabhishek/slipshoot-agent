// The browser only talks to this origin. Requests to /api/backend/* are proxied by
// app/api/backend/[...path]/route.ts (which forwards Entra Bearer tokens in Azure and
// local headers in local development).
/** @type {import('next').NextConfig} */
const config = {
  output: "standalone",
  poweredByHeader: false,
};

export default config;
