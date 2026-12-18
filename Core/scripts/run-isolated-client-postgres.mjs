// Local-only, disposable PostgreSQL qualification. No URL, external cluster or install path.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const core = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [option, ...extra] = process.argv.slice(2);
if (!option?.startsWith("--pg-bin=") || !isAbsolute(option.slice(9)) ||
    extra.length || process.env.VERCEL || process.getuid() === 0)
  throw Error("Supply only --pg-bin=/absolute/installed/postgresql@17/bin as an unprivileged local user.");
const bin = await realpath(option.slice(9));
const env = { PATH: "/usr/bin:/bin", LC_ALL: "C", TZ: "UTC" };
const tests = ["tests/approval-integrity-postgres.test.mjs", "tests/focused-context-postgres.test.mjs"];
const vitest = join(core, "node_modules/vitest/vitest.mjs");
for (const name of ["initdb", "pg_ctl", "postgres", "psql"]) {
  const { stdout } = await execute(join(bin, name), ["--version"], { env, timeout: 10000 });
  if (!/\(PostgreSQL\) 17\./.test(stdout)) throw Error("PostgreSQL 17 required");
}
for (const file of [vitest, ...tests.map(name => join(core, name))])
  if (!(await lstat(file)).isFile()) throw Error("Local Vitest and both fixture suites required");
for (const name of [".env", ".env.local", ".env.test", ".env.test.local"])
  if (existsSync(join(core, name))) throw Error("Run from a clean worktree without environment files");

// Never load a glob, a locally modified migration, or credentials from an environment file.
const migrations = [];
for (const [name, hash] of [
  ["001_memory_v0_1.sql", "d86d2740b9d0c4221b9bb947a8ab76c5bd7814f4be3e330332473b17808d5fd4"],
  ["002_shared_context_v0_2.sql", "0a8256ab85bb79c3c20ac784f2d368e71d07bf15977132384e2853dbc7d617a1"],
  ["003_durable_continuity.sql", "ca848d45adc9cb064d9d88fe59be3e9ff37a2564d533fdd9eab35b6d5d47170d"],
]) {
  const sql = await readFile(join(core, "migrations", name), "utf8");
  if (createHash("sha256").update(sql).digest("hex") !== hash) throw Error("Unreviewed migration " + name);
  migrations.push(sql);
}

process.umask(0o077);
const root = await mkdtemp(join(await realpath("/tmp"), "bob-client-pg-"));
const data = join(root, "pg-data"), marker = join(root, "fixture.json");
const fixture = JSON.stringify({ root, bin, nonce: randomUUID() });
const owned = await lstat(root);
await writeFile(marker, fixture, { mode: 0o600, flag: "wx" });
const local = { ...env, HOME: root, TMPDIR: root, PGPASSFILE: join(root, "no-password"), PGSERVICEFILE: "/dev/null" };
const user = "bob_client_fixture";
const controller = new AbortController();
function interrupted() { controller.abort(); }
process.on("SIGINT", interrupted);
process.on("SIGTERM", interrupted);

async function checkOwner() {
  const now = await lstat(root);
  if (!/^\/(?:private\/)?tmp\/bob-client-pg-[A-Za-z0-9]{6}$/.test(root) ||
      !now.isDirectory() || now.dev !== owned.dev || now.ino !== owned.ino ||
      now.uid !== process.getuid() || (now.mode & 0o077) || await realpath(root) !== root ||
      !(await lstat(marker)).isFile() || await readFile(marker, "utf8") !== fixture)
    throw Error("Refusing cleanup without matching disposable fixture identity");
}
const pg = (name, args) => execute(join(bin, name), args,
  { cwd: root, env: local, timeout: 45000, maxBuffer: 1024 * 1024 });
const query = sql => pg("psql", ["-X", "-qAtw", "-v", "ON_ERROR_STOP=1", "-h", root,
  "-p", "55432", "-U", user, "-d", "postgres", "-c", sql]);

let started = false, results;
try {
  await checkOwner();
  await pg("initdb", ["-D", data, "-U", user, "--auth-local=trust", "--auth-host=reject",
    "--encoding=UTF8", "--no-locale"]);
  controller.signal.throwIfAborted();
  await pg("pg_ctl", ["-D", data, "-l", join(root, "server.log"), "-w", "-t", "30", "-o",
    "-p 55432 -c listen_addresses='' -c unix_socket_directories='" + root +
    "' -c unix_socket_permissions=0700 -c fsync=on -c statement_timeout=30000", "start"]);
  started = true;
  const { stdout } = await query("SELECT current_setting('listen_addresses')='' " +
    "AND current_setting('unix_socket_directories')='" + root + "' AND inet_server_addr() IS NULL " +
    "AND current_setting('data_directory')='" + data + "' AND current_database()='postgres' " +
    "AND current_user='" + user + "' AND current_setting('fsync')='on' " +
    "AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace)");
  if (stdout.trim() !== "t") throw Error("Expected an empty, owned, Unix-only PostgreSQL fixture");
  for (const sql of migrations) await query(sql);
  controller.signal.throwIfAborted();
  const { stdout: report } = await execute(process.execPath, [
    vitest, "run", ...tests, "--no-file-parallelism", "--reporter=json",
  ], { cwd: core, timeout: 180000, signal: controller.signal, maxBuffer: 4 * 1024 * 1024,
    env: { ...local, BOB_LOCAL_PG_FIXTURE: fixture } });
  const summary = JSON.parse(report);
  if (!summary.success || summary.testResults.length !== tests.length ||
      summary.numTotalTests !== summary.numPassedTests ||
      !tests.every(file => summary.testResults.some(suite => suite.name === join(core, file) &&
        suite.status === "passed" && suite.assertionResults.length > 0 &&
        suite.assertionResults.every(test => test.status === "passed"))))
    throw Error("Both isolated suites must pass without skipped tests");
  results = summary.testResults.map(suite => ({ file: suite.name, passed: suite.assertionResults.length }));
} finally {
  try {
    await checkOwner();
    if (started || existsSync(join(data, "postmaster.pid"))) {
      if (await realpath(data) !== data) throw Error("Unrecognized local data directory");
      await pg("pg_ctl", ["-D", data, "-m", "fast", "-w", "-t", "30", "stop"]);
    }
    await checkOwner();
    if (existsSync(join(data, "postmaster.pid")) || existsSync(join(root, ".s.PGSQL.55432")))
      throw Error("Cannot remove a running fixture");
    await rm(root, { recursive: true, force: false });
  } catch (error) {
    console.error("Cleanup incomplete. Inspect only this disposable fixture:", root);
    throw error;
  } finally {
    process.off("SIGINT", interrupted);
    process.off("SIGTERM", interrupted);
  }
}
controller.signal.throwIfAborted();
console.log(JSON.stringify({ syntheticOnly: true, postgres: 17, tcp: false,
  migrations: [1, 2, 3], results, fixtureRemoved: true }));
