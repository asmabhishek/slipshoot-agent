import type { IncomingMessage, ServerResponse } from "node:http";
import type { HttpError } from "../core/http.js";

/**
 * Contract every simulated channel (WhatsApp, Instagram, email, ...) implements.
 * The host server owns transport, static UI and security checks; a provider owns
 * its public API shape, webhook payloads, error format and in-memory state.
 */
export interface ChannelProvider {
  /** URL-safe ID used for `/sim/<id>/` control routes and the `/<id>/` UI folder. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Handles simulator-only routes under `/sim/<id>/<action>`. Returns false if the action is unknown. */
  handleControl(req: IncomingMessage, res: ServerResponse, action: string): Promise<boolean>;
  /** True when the path belongs to the provider's emulated public API. */
  ownsApiPath(path: string): boolean;
  handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void>;
  /** Shapes errors on the provider's public API the way the real platform does. */
  apiError(error: HttpError | null): { status: number; body: unknown };
}
