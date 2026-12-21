import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpError, json } from "./core/http.js";
import { createProviders } from "./providers/registry.js";
import type { ChannelProvider } from "./providers/types.js";

const contentTypes: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

// Loads public/ once at startup so request paths are never resolved against the file system.
function loadStatic(root: string) {
  const files = new Map<string, { type: string; body: Buffer }>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const type = contentTypes[extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const file = join(entry.parentPath, entry.name);
    const route = `/${relative(root, file).split(sep).join("/")}`;
    const body = readFileSync(file);
    files.set(route, { type, body });
    if (route.endsWith("/index.html")) files.set(route.slice(0, -"index.html".length), { type, body });
  }
  return files;
}

export function createSimulator(providers: ChannelProvider[] = createProviders()) {
  const files = loadStatic(fileURLToPath(new URL("../public", import.meta.url)));
  const byId = new Map(providers.map((provider) => [provider.id, provider]));

  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    let apiOwner: ChannelProvider | undefined;
    try {
      const host = req.headers.host;
      const port = req.socket.localPort;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}` &&
          !(port === 80 && (host === "127.0.0.1" || host === "localhost"))) {
        throw new HttpError(403, "Use the simulator's loopback address.");
      }
      if (req.headers.origin && req.headers.origin !== `http://${host}`) {
        throw new HttpError(403, "Cross-origin requests are not permitted.");
      }
      const path = new URL(req.url ?? "/", `http://${host}`).pathname;

      const file = files.get(path);
      if (req.method === "GET" && file) {
        res.writeHead(200, { "Content-Type": `${file.type}; charset=utf-8` });
        res.end(file.body);
        return;
      }
      if (path === "/sim/providers" && req.method === "GET") {
        json(res, 200, providers.map(({ id, name, description }) => ({ id, name, description, ui: `/${id}/` })));
        return;
      }
      const control = /^\/sim\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(path);
      if (control) {
        const provider = byId.get(control[1] ?? "");
        if (provider && await provider.handleControl(req, res, control[2] ?? "")) return;
        throw new HttpError(404, "Unknown simulator action.");
      }
      apiOwner = providers.find((provider) => provider.ownsApiPath(path));
      if (apiOwner) {
        await apiOwner.handleApi(req, res, path);
        return;
      }
      throw new HttpError(404, "Unknown route.");
    } catch (error) {
      if (!(error instanceof HttpError)) console.error("Simulator request failed:", error);
      const known = error instanceof HttpError ? error : null;
      if (apiOwner) {
        const { status, body } = apiOwner.apiError(known);
        json(res, status, body);
      } else {
        json(res, known?.status ?? 500, { error: { message: known?.message ?? "Unexpected simulator error." } });
      }
    }
  });
}
