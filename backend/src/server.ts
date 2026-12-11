import dotenv from "dotenv";
import path from "node:path";

async function start(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, "../../.env") });
  const { app } = await import("./app.js");
  const { databaseReady } = await import("./config/database.js");
  await databaseReady;
  const port = Number(process.env.PORT ?? 5000);
  app.listen(port, () => console.log(`Backend listening on http://localhost:${port}`));
}

void start();
