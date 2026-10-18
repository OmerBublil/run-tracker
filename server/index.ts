import { networkInterfaces } from "node:os";

// Load .env before the app modules read their settings.
try {
  process.loadEnvFile();
} catch {
  // no .env: Strava stays unconfigured and the app has no password
}

const { createApp } = await import("./app.ts");
const { closeStore, initStore } = await import("./store.ts");
const { authRequired } = await import("./auth.ts");
const strava = await import("./strava.ts");

const storage = await initStore();
const app = createApp();

// Hosts pass the port in PORT; locally it is API_PORT (the Vite proxy targets it).
const port = Number(process.env.PORT ?? process.env.API_PORT ?? 4100);
const hosted = Boolean(process.env.RENDER || process.env.PORT);

/** Addresses a phone on the same Wi-Fi can use. */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === "IPv4" && !n.internal)
    .map((n) => n!.address);
}

const server = app.listen(port, () => {
  console.log(`API on port ${port}, data in ${storage}`);
  if (process.env.NODE_ENV === "production" && !hosted) {
    for (const ip of lanAddresses()) console.log(`From your phone on the same Wi-Fi: http://${ip}:${port}`);
  }
  if (!authRequired()) {
    console.log(hosted ? "WARNING: APP_PASSWORD is not set, so anyone with the address can open the app." : "No APP_PASSWORD: the app is open (fine on your own computer).");
  }
  if (!strava.isConfigured()) console.log("Strava not configured: set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET.");
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EADDRINUSE") throw err;
  console.error(`Port ${port} is already in use, probably by another copy of this app (npm run dev or npm run serve).`);
  console.error(`Stop it first, or pick another port: API_PORT=4200 npm start`);
  process.exit(1);
});

// Hosts stop the app with SIGTERM on every deploy; finish pending writes first.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close();
    void closeStore().finally(() => process.exit(0));
  });
}
