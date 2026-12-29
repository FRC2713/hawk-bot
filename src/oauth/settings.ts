import { config } from "../config.js";
import { ApiError } from "./http.js";

/**
 * MCP OAuth: Hawk Bot is the authorization server for its own /mcp and nothing
 * else, the way Hawk Eye and Hawk Shop are for theirs. hawk_suite's gateway
 * still does the Slack sign-in; this only issues tokens to someone the gateway
 * has already identified. It adds no Slack scope of any kind.
 */
export const oauthScopes = ["attendance:read"] as const;
export type OAuthScope = (typeof oauthScopes)[number];
export const scopeLabels: Record<OAuthScope, string> = {
  "attendance:read":
    "Read the meeting schedule, who says they're coming, and your own attendance",
};

const minute = 60_000;
export const PENDING_TTL = 10 * minute;
export const CODE_TTL = minute;
export const ACCESS_TTL = 60 * minute;
/** Counted from approval; refreshing never extends it. Slack membership is
 * checked only at approval, so when someone leaves the team, run oauth:revoke
 * for them instead of waiting for this. */
export const GRANT_TTL = 90 * 24 * 60 * minute;
export const UNUSED_CLIENT_TTL = 24 * 60 * minute;

/** config.ts refuses to start with this on and no gateway or HTTPS origin. */
export function requireOAuth(): void {
  if (!config().MCP_OAUTH_ENABLED)
    throw new ApiError(404, "not_found", "MCP OAuth is disabled");
}

export const issuer = (): string => new URL(config().PUBLIC_URL).origin;
export const mcpResource = (): string => `${issuer()}/mcp`;
export const resourceMetadataUrl = (): string =>
  `${issuer()}/.well-known/oauth-protected-resource/mcp`;

export function parseScope(value: string | null): OAuthScope[] | undefined {
  if (value === null || value.trim() === "") return [...oauthScopes];
  const requested = [...new Set(value.trim().split(/ +/))];
  if (requested.some((s) => !(oauthScopes as readonly string[]).includes(s)))
    return undefined;
  return oauthScopes.filter((s) => requested.includes(s));
}
