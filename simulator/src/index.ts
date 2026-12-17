import { createSimulator } from "./server.js";

if (process.env.NODE_ENV === "production") throw new Error("The simulator is for local development only.");
const port = Number(process.env.SIM_PORT ?? 4174);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SIM_PORT must be a valid TCP port.");

createSimulator().listen(port, "127.0.0.1", () => {
  console.log(`Local channel simulator: http://127.0.0.1:${port}`);
});
