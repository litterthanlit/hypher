/**
 * One-click connect, device-style (RFC 8628). The CLI shows a short user code
 * and a link, and polls with a separate device code it never shows. The
 * builder compares the code in the browser and clicks Approve. The browser
 * opens only when a terminal is attached; otherwise the link is printed.
 */
import { spawn } from "node:child_process";
import { machineName } from "./env.mjs";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function openBrowser(url, env) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  try {
    const child = spawn(opener, [url], { env, stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {ReturnType<import("./api.mjs").createClient>} client
 * @param {{ purpose: "connect" | "link" | "approve" | "retire", repository?: string | null, projectId?: string | null, itemId?: string | null, branch?: string | null, reason?: string | null, io: any, noBrowser?: boolean }} options
 * @returns {Promise<{ ok: true, result: any } | { ok: false, error: string }>}
 */
export async function runDeviceFlow(client, { purpose, repository, projectId, itemId, branch, reason, io, noBrowser }) {
  const needsAuth = purpose === "link" || purpose === "approve" || purpose === "retire";
  const started = await client.send("POST", "/api/cli/device", {
    body: {
      purpose,
      machineName: machineName(io.env),
      ...(repository ? { repository } : {}),
      ...(projectId ? { projectId } : {}),
      ...(itemId ? { itemId } : {}),
      ...(branch ? { branch } : {}),
      ...(reason ? { reason } : {}),
    },
    auth: needsAuth,
  });
  if (!started.ok || !started.json?.deviceCode) {
    return {
      ok: false,
      error: started.json?.error_description ?? started.json?.error ?? `Hypher could not start the confirmation (HTTP ${started.status}).`,
    };
  }
  const { deviceCode, userCode, verificationUri, verificationUriComplete, expiresIn = 600 } = started.json;
  const rawInterval = Number(started.json.interval);
  let interval = (Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : 5) * 1000;
  const label = purpose === "link"
    ? `Link ${repository}`
    : purpose === "approve"
      ? `Approve ${itemId}`
      : purpose === "retire"
        ? `Retire ${itemId}`
        : "Connect this computer";
  // The link carries the code, so a person who clicks it only compares and approves.
  const link = verificationUriComplete ?? verificationUri;
  io.out(`  ${label} → ${link}   code ${userCode}`);
  io.out("  Open the link, check that the code matches, and click Approve.");
  if (io.isTTY && !noBrowser) openBrowser(link, io.env);

  const deadline = Date.now() + expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(interval);
    const polled = await client.send("POST", "/api/cli/device/token", { body: { deviceCode }, auth: false });
    if (polled.ok && polled.json?.status === "approved") return { ok: true, result: polled.json };
    const error = polled.json?.error;
    if (error === "authorization_pending") continue;
    if (error === "slow_down") {
      interval += 5_000;
      continue;
    }
    if (error === "access_denied") return { ok: false, error: "The request was cancelled in the browser." };
    if (error === "expired_token") return { ok: false, error: "The code expired. Run the command again." };
    return { ok: false, error: polled.json?.error_description ?? error ?? `Unexpected answer (HTTP ${polled.status}).` };
  }
  return { ok: false, error: "The code expired. Run the command again." };
}
