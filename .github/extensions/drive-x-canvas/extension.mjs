import { createServer } from "node:http";
import { joinSession, createCanvas } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
const servers = new Map();
const dashboardState = new Map();

function getState(instanceId) {
    if (!dashboardState.has(instanceId)) {
        dashboardState.set(instanceId, {
            fleet: 24,
            available: 18,
            rented: 6,
            bookingsToday: 9,
            updatedAt: new Date().toISOString(),
        });
    }
    return dashboardState.get(instanceId);
}

function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

function renderHtml(instanceId) {
    const state = getState(instanceId);
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>DriveX Dashboard</title>
    <style>
      :root { --status-bar-color: var(--background-color-default, #ffffff); }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--background-color-default, #ffffff);
        color: var(--text-color-default, #1f2328);
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      }
      main { max-width: 960px; margin: 0 auto; padding: 32px 24px; }
      header { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
      h1 { margin: 0; font-size: var(--text-title-large, 26px); }
      button {
        border: 1px solid var(--border-color-default, #d0d7de);
        border-radius: 8px;
        background: var(--background-color-default, #ffffff);
        color: var(--text-color-default, #1f2328);
        padding: 8px 12px;
        cursor: pointer;
        font: inherit;
      }
      button:hover { background: var(--background-color-muted, #f6f8fa); }
      .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 24px; }
      .card {
        border: 1px solid var(--border-color-default, #d0d7de);
        border-radius: 12px;
        padding: 18px;
        background: var(--background-color-subtle, #f6f8fa);
      }
      .metric { display: block; font-size: 30px; font-weight: 700; margin-top: 6px; }
      .label { color: var(--text-color-muted, #656d76); font-size: 13px; }
      .status { margin-top: 20px; color: var(--text-color-muted, #656d76); font-size: 13px; }
      @media (max-width: 640px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    </style>
  </head>
  <body>
    <main>
      <header>
        <h1>DriveX Rental Overview</h1>
        <button id="refresh" type="button">Refresh</button>
      </header>
      <section class="grid" aria-label="Fleet metrics">
        <article class="card"><span class="label">Fleet</span><strong class="metric">${state.fleet}</strong></article>
        <article class="card"><span class="label">Available</span><strong class="metric">${state.available}</strong></article>
        <article class="card"><span class="label">Rented</span><strong class="metric">${state.rented}</strong></article>
        <article class="card"><span class="label">Bookings today</span><strong class="metric">${state.bookingsToday}</strong></article>
      </section>
      <p class="status">Last updated: <time id="updated">${escapeHtml(state.updatedAt)}</time></p>
    </main>
    <script>
      document.getElementById("refresh").addEventListener("click", async () => {
        const response = await fetch("/api/refresh", { method: "POST" });
        if (!response.ok) return;
        const state = await response.json();
        document.querySelectorAll(".metric")[0].textContent = state.fleet;
        document.querySelectorAll(".metric")[1].textContent = state.available;
        document.querySelectorAll(".metric")[2].textContent = state.rented;
        document.querySelectorAll(".metric")[3].textContent = state.bookingsToday;
        document.getElementById("updated").textContent = state.updatedAt;
      });
    </script>
  </body>
</html>`;
}

async function startServer(instanceId) {
    const server = createServer((req, res) => {
        if (req.url === "/api/state" && req.method === "GET") {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(getState(instanceId)));
            return;
        }
        if (req.url === "/api/refresh" && req.method === "POST") {
            const state = getState(instanceId);
            state.bookingsToday += state.bookingsToday % 2 === 0 ? 1 : 0;
            state.updatedAt = new Date().toISOString();
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(state));
            return;
        }
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(renderHtml(instanceId));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return { server, url: `http://127.0.0.1:${port}/` };
}

const actionHandlers = {
    refresh: async (ctx) => {
        const state = getState(ctx.instanceId);
        state.updatedAt = new Date().toISOString();
        return state;
    },
};

const [declaration] = manifest.canvases;

await joinSession({
    canvases: { definitions: [
        createCanvas({
            ...declaration,
            actions: declaration.actions?.map((action) => {
                const handler = Object.hasOwn(actionHandlers, action.name)
                    ? actionHandlers[action.name]
                    : undefined;
                if (typeof handler !== "function") {
                    throw new Error(`No handler for action "${action.name}" declared in extension.json`);
                }
                return { ...action, handler };
            }),
            open: async (ctx) => {
                let entry = servers.get(ctx.instanceId);
                if (!entry) {
                    entry = await startServer(ctx.instanceId);
                    servers.set(ctx.instanceId, entry);
                }
                return {
                    title: declaration.displayName,
                    url: entry.url,
                };
            },
            onClose: async (ctx) => {
                const entry = servers.get(ctx.instanceId);
                if (entry) {
                    servers.delete(ctx.instanceId);
                    await new Promise((resolve) => entry.server.close(() => resolve()));
                }
            },
        }),
    ] },
});
