import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

const candidates = [".venv", ".env.local", ".env"];

for (const file of candidates) {
  const fullPath = path.join(process.cwd(), file);
  if (!fs.existsSync(fullPath)) continue;
  const parsed = dotenv.parse(fs.readFileSync(fullPath));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

const nextConfig = {
  reactStrictMode: true,
};

export default nextConfig;
