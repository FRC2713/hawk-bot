import { APP_NAME } from "../brand.js";
import { escapeHtml, header, layout } from "./pages.js";

/** Consent and connected-app pages for MCP sign-in. Pure, like pages.ts. */

export function connectErrorPage(message: string): string {
  return layout(
    `Connect an app — ${APP_NAME}`,
    `${header("The app can't connect")}
<p role="alert">${escapeHtml(message)}</p>`
  );
}

export function consentPage(args: {
  requestId: string;
  clientName: string;
  redirectLabel: string;
  access: readonly string[];
}): string {
  return layout(
    `Connect ${args.clientName} — ${APP_NAME}`,
    `${header(`Connect ${args.clientName}`)}
<div class="card">
<p><strong>App:</strong> ${escapeHtml(args.clientName)}
<span class="muted">(name not verified)</span></p>
<p><strong>Returns to:</strong> ${escapeHtml(args.redirectLabel)}</p>
<p><strong>Access:</strong></p>
<ul>${args.access.map((label) => `<li>${escapeHtml(label)}</li>`).join("")}</ul>
<p><strong>Lasts:</strong> 90 days, or until you disconnect it</p>
</div>
<p>The app and its AI provider will see what it reads, including the names of
people coming to meetings. Many of them are students. It can't change anything.
Approve only if you started this from an app you trust and recognize the return
address.</p>
<form method="post" action="/oauth/authorize" class="row">
<input type="hidden" name="request" value="${escapeHtml(args.requestId)}">
<button type="submit" name="decision" value="approve">Approve</button>
<button type="submit" name="decision" value="deny" class="subtle">Deny</button>
</form>
<p><a href="/oauth/connections">Manage connected apps</a></p>`
  );
}

export function connectionsPage(args: {
  address: string;
  error?: string;
  connections: readonly {
    grantId: number;
    clientName: string;
    redirectLabel: string;
    lastUsed: string;
    ends: string;
  }[];
}): string {
  const cards = args.connections
    .map(
      (c) => `<div class="card">
<div class="setting-key">${escapeHtml(c.clientName)}</div>
<p class="summary">Returns to ${escapeHtml(c.redirectLabel)}. Last used:
${escapeHtml(c.lastUsed)}. Ends: ${escapeHtml(c.ends)}.</p>
<form method="post" action="/oauth/connections">
<input type="hidden" name="grant" value="${c.grantId}">
<button class="subtle" type="submit" aria-label="Disconnect ${escapeHtml(c.clientName)}">Disconnect</button>
</form>
</div>`
    )
    .join("\n");
  return layout(
    `Connected apps — ${APP_NAME}`,
    `${header("Connected apps")}
${args.error ? `<div class="flash err" role="alert">${escapeHtml(args.error)}</div>` : ""}
<p>To connect an app, add this MCP server address in it, then sign in and
approve: <code>${escapeHtml(args.address)}</code></p>
${cards || `<p class="muted">No connected apps.</p>`}`
  );
}
