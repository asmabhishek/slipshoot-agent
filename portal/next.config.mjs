// The browser only talks to this origin. Next forwards /api/backend/* to the local backend, so
// the backend needs no CORS and stays closed to pages on other origins.
const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/api/backend/:path*", destination: `${backend}/local/:path*` }];
  },
};

export default config;
