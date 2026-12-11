import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = path.join(rootDir, "apps", "api");
const [cmd, ...args] = process.argv.slice(2);

if (!cmd) {
  console.error("Usage: node scripts/with-api.mjs <command> [...args]");
  process.exit(1);
}

const localPython = path.join(
  process.env.LOCALAPPDATA || "",
  "Programs",
  "Python",
  "Python312",
  "python.exe",
);
const pythonBin = fs.existsSync(localPython) ? localPython : "python";
const npmBin = process.platform === "win32" && cmd === "npm" ? "npm.cmd" : cmd;

const apiProc = spawn(
  pythonBin,
  ["-m", "uvicorn", "main:app", "--reload", "--port", "8000", "--log-level", "info"],
  { cwd: apiDir, stdio: "inherit" },
);

const appProc = spawn(npmBin, args, {
  cwd: rootDir,
  stdio: "inherit",
  shell: process.platform === "win32",
});

function shutdown(code = 0) {
  apiProc.kill();
  appProc.kill();
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
appProc.on("exit", code => shutdown(code ?? 0));
