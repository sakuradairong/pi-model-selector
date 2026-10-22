import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const versions = process.argv.slice(2);
if (versions.length === 0) versions.push("1.0.0", "1.3.0");
for (const version of versions) {
  if (!/^1\.\d+\.\d+$/.test(version)) {
    throw new Error(`Use an exact Pi 1.x release, not a range: ${version}`);
  }
}
let original;
try {
  original = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
} catch (error) {
  throw new Error("Unable to read the selector package manifest", { cause: error });
}
const npmCli = findNpmCli();

function runNpm(args, cwd, timeout = 120000) {
  // Execute npm's JS entry with this exact Node runtime; never invoke a shell
  // or rely on npm.cmd quoting on Windows.
  const result = spawnSync(process.execPath, [npmCli, ...args], {
    cwd, encoding: "utf8", timeout, maxBuffer: 10 * 1024 * 1024,
    shell: false,
  });
  if (result.status !== 0 || result.error) {
    throw new Error(`npm ${args.join(" ")} failed:\n${
      result.error?.message ?? ""
    }\n${result.stdout?.slice(-10000) ?? ""}\n${result.stderr?.slice(-3000) ?? ""}`);
  }
  return result.stdout;
}

function findNpmCli() {
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
    join(dirname(dirname(process.execPath)), "lib/node_modules/npm/bin/npm-cli.js"),
  ];
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    candidates.push(
      join(directory, "npm"),
      join(directory, "node_modules/npm/bin/npm-cli.js"),
    );
  }
  for (const candidate of candidates) {
    if (!candidate || !existsSync(candidate)) continue;
    const resolved = realpathSync(candidate);
    if (resolved.endsWith("npm-cli.js")) return resolved;
  }
  throw new Error("Cannot locate npm-cli.js. Run via npm run test:compat instead.");
}

for (const version of versions) {
  const directory = await mkdtemp(join(tmpdir(), `pi-selector-${version}-`));
  let passed = false;
  try {
    console.log(`\nPi ${version} · Node ${process.version} · ${directory}`);
    for (const path of ["src", "test", "tsconfig.json"]) {
      await cp(join(root, path), join(directory, path), { recursive: true });
    }
    const manifest = structuredClone(original);
    manifest.private = true;
    for (const field of ["devDependencies", "overrides"]) {
      for (const name of Object.keys(manifest[field])) {
        if (name.startsWith("@earendil-works/")) manifest[field][name] = version;
      }
    }
    await writeFile(join(directory, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    runNpm(["install", "--ignore-scripts", "--no-audit", "--no-fund"], directory, 180000);
    const dependencies = JSON.parse(runNpm(["ls", "--all", "--json"], directory));
    const found = new Set();
    function inspect(tree) {
      for (const [name, item] of Object.entries(tree.dependencies ?? {})) {
        if (name.startsWith("@earendil-works/")) {
          if (item.version !== version) {
            throw new Error(`Mixed Pi family: ${name}@${item.version}, expected ${version}`);
          }
          found.add(name);
        }
        inspect(item);
      }
    }
    inspect(dependencies);
    console.log(`Exact companion versions verified (${found.size} packages).`);
    const output = runNpm(["run", "check"], directory);
    const summary = output.split("\n").filter((line) => /^(ℹ |# (tests|pass|fail|cancelled|skipped))/.test(line));
    console.log(summary.join("\n"));
    console.log(`Pi ${version}: PASS (strict source typecheck + complete tests)`);
    passed = true;
  } finally {
    if (passed) await rm(directory, { recursive: true, force: true });
    else console.error(`Failed compatibility workspace retained: ${directory}`);
  }
}
