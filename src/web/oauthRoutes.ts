import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { CustomRoute } from "@slack/bolt";
import { config } from "../config.js";
import { handleMcp } from "../mcp/server.js";
import {
  finishAuthorization,
  startAuthorization,
  type AuthorizeView,
} from "../oauth/authorize.js";
import {
  authorizationServerMetadata,
  protectedResourceMetadata,
  register,
  revoke,
  token,
} from "../oauth/handlers.js";
import { redirectLabel } from "../oauth/redirectUris.js";
import { issuer, mcpResource, scopeLabels } from "../oauth/settings.js";
import { disconnect, listConnections } from "../oauth/store.js";
import {
  connectErrorPage,
  connectionsPage,
  consentPage,
} from "./oauthPages.js";

/**
 * The HTTP side of MCP. hawk_suite's gateway lets /mcp, the discovery documents
 * and the token endpoints through without a session, because each checks its
 * own credentials. The two pages a person sees need the gateway's identity.
 */

type Handler = (
  req: IncomingMessage,
  res: ServerResponse
) => void | Promise<void>;

export type PageTools = {
  guarded: (handler: Handler) => Handler;
  /** slack:<team>:<user>, or undefined with no gateway identity. */
  subject: (req: IncomingMessage) => string | undefined;
  isSameOrigin: (req: IncomingMessage) => boolean;
  readForm: (req: IncomingMessage) => Promise<URLSearchParams>;
};

/** Runs a fetch-style handler on Bolt's Node server. */
function web(handler: (request: Request) => Response | Promise<Response>) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const headers = new Headers();
    for (const [name, values] of Object.entries(req.headersDistinct))
      for (const value of values ?? []) headers.append(name, value);
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const response = await handler(
      new Request(new URL(req.url ?? "/", config().PUBLIC_URL), {
        method: req.method,
        headers,
        ...(hasBody
          ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" }
          : {}),
      } as RequestInit)
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(
      req.method === "HEAD"
        ? undefined
        : Buffer.from(await response.arrayBuffer())
    );
  };
}

function sendPage(res: ServerResponse, code: number, body: string): void {
  res.writeHead(code, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "private, no-store",
    "referrer-policy": "same-origin",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
  });
  res.end(body);
}

function redirect(res: ServerResponse, code: number, location: string): void {
  res.writeHead(code, { location, "cache-control": "no-store" });
  res.end();
}

const single = (form: URLSearchParams, name: string): string | undefined => {
  const values = form.getAll(name);
  return values.length === 1 ? values[0] : undefined;
};

const when = (time: number | null): string =>
  time === null
    ? "never"
    : new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: config().TZ,
        timeZoneName: "short",
      }).format(time);

export function oauthRoutes(tools: PageTools): CustomRoute[] {
  /** The signed-in member, or undefined once a refusal has been sent. */
  const member = (
    req: IncomingMessage,
    res: ServerResponse
  ): string | undefined => {
    if (!config().MCP_OAUTH_ENABLED) {
      sendPage(res, 404, connectErrorPage("MCP connections are turned off."));
      return undefined;
    }
    if (req.method === "POST" && !tools.isSameOrigin(req)) {
      sendPage(res, 403, connectErrorPage("Cross-origin request refused."));
      return undefined;
    }
    const subject = tools.subject(req);
    if (!subject)
      sendPage(
        res,
        401,
        connectErrorPage("Sign in with Hawk Suite to connect an app.")
      );
    return subject;
  };

  const authorize: Handler = async (req, res) => {
    const subject = member(req, res);
    if (!subject) return;
    let view: AuthorizeView;
    if (req.method === "POST") {
      const form = await tools.readForm(req);
      const request = single(form, "request");
      const decision = single(form, "decision");
      const location =
        request && (decision === "approve" || decision === "deny")
          ? finishAuthorization(request, subject, decision === "approve")
          : undefined;
      if (location) return redirect(res, 303, location);
      view = {
        kind: "error",
        status: 400,
        message: "This connection request expired. Start again from the app.",
      };
    } else
      view = startAuthorization(
        new URL(req.url ?? "/", issuer()).searchParams,
        subject
      );
    if (view.kind === "redirect") return redirect(res, 302, view.location);
    if (view.kind === "error")
      return sendPage(res, view.status, connectErrorPage(view.message));
    sendPage(
      res,
      200,
      consentPage({
        requestId: view.requestId,
        clientName: view.clientName,
        redirectLabel: view.redirectLabel,
        access: view.scope.map((scope) => scopeLabels[scope]),
      })
    );
  };

  const connections: Handler = async (req, res) => {
    const subject = member(req, res);
    if (!subject) return;
    let error: string | undefined;
    if (req.method === "POST") {
      const grant = Number(single(await tools.readForm(req), "grant"));
      if (
        Number.isSafeInteger(grant) &&
        grant > 0 &&
        disconnect(grant, subject, Date.now())
      )
        return redirect(res, 303, "/oauth/connections");
      error = "This connection has expired or was already disconnected.";
    }
    sendPage(
      res,
      error ? 400 : 200,
      connectionsPage({
        address: mcpResource(),
        error,
        connections: listConnections(subject, Date.now()).map((c) => ({
          grantId: c.grantId,
          clientName: c.clientName,
          redirectLabel: redirectLabel(c.redirectUri),
          lastUsed: when(c.lastUsedAt),
          ends: when(c.expiresAt),
        })),
      })
    );
  };

  const route = (path: string, method: string[], handler: Handler) => ({
    path,
    method,
    handler: tools.guarded(handler),
  });
  return [
    route("/mcp", ["POST", "GET", "DELETE"], web(handleMcp)),
    route(
      "/.well-known/oauth-protected-resource",
      ["GET", "HEAD"],
      web(protectedResourceMetadata)
    ),
    route(
      "/.well-known/oauth-protected-resource/mcp",
      ["GET", "HEAD"],
      web(protectedResourceMetadata)
    ),
    route(
      "/.well-known/oauth-authorization-server",
      ["GET", "HEAD"],
      web(authorizationServerMetadata)
    ),
    route(
      "/oauth/register",
      ["POST"],
      web((r) => register(r))
    ),
    route(
      "/oauth/token",
      ["POST"],
      web((r) => token(r))
    ),
    route(
      "/oauth/revoke",
      ["POST"],
      web((r) => revoke(r))
    ),
    route("/oauth/authorize", ["GET", "HEAD", "POST"], authorize),
    route("/oauth/connections", ["GET", "HEAD", "POST"], connections),
  ];
}
