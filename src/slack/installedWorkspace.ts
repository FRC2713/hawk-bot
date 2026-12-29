import { WebClient } from "@slack/web-api";
import { anyInstallation } from "../db/repo.js";

/** The installed workspace's bot client — the same pattern as scheduler.ts. */
export function installedWorkspace():
  { client: WebClient; teamId: string } | undefined {
  const installation = anyInstallation();
  if (!installation) return undefined;
  const payload = installation.payload as { bot?: { token?: string } };
  const token = payload.bot?.token;
  if (!token) return undefined;
  return { client: new WebClient(token), teamId: installation.teamId };
}
