import type { WebClient } from "@slack/web-api";
import { log } from "../logger.js";

const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { name: string; at: number }>();

/** The name people see in Slack, or the bare id when Slack won't say. */
async function memberName(client: WebClient, userId: string): Promise<string> {
  const cached = cache.get(userId);
  if (cached && Date.now() - cached.at < TTL_MS) return cached.name;
  try {
    const { user } = await client.users.info({ user: userId });
    const name =
      user?.profile?.display_name || user?.real_name || user?.name || userId;
    cache.set(userId, { name, at: Date.now() });
    return name;
  } catch (error) {
    log.warn("could not resolve member name", { userId, error: String(error) });
    return cached?.name ?? userId;
  }
}

export function memberNames(
  client: WebClient,
  userIds: readonly string[]
): Promise<string[]> {
  return Promise.all(userIds.map((id) => memberName(client, id)));
}

/** Test seam. */
export function forgetMemberNames(): void {
  cache.clear();
}
