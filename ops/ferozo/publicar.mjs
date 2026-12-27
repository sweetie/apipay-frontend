import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";

// Ferozo puede exportar los archivos sin incluir el directorio .git.
function snapshot(source, dest) {
  const hash = createHash("sha256");
  function copy(name) {
    const file = join(source, name);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      for (const part of readdirSync(file).sort()) copy(join(name, part));
    } else {
      if (!stat.isFile()) throw Error();
      const data = readFileSync(file);
      hash.update(JSON.stringify([name, data.length])).update(data);
      if (dest) {
        mkdirSync(dirname(join(dest, name)), { recursive: true });
        writeFileSync(join(dest, name), data);
      }
    }
  }
  for (const file of [
    ".nvmrc",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "vite.config.ts",
    "index.html",
    "src",
    "server",
    "test",
  ])
    copy(file);
  return hash.digest("hex");
}

function build(cwd) {
  if (
    readFileSync(join(cwd, ".nvmrc"), "utf8").trim() !== process.versions.node
  )
    throw Error();
  for (const args of [
    ["ci", "--ignore-scripts", "--no-audit", "--no-fund"],
    ["test"],
    ["run", "build:qa"],
  ]) {
    execFileSync("npm", args, { cwd, stdio: "ignore", timeout: 240000 });
  }
  execFileSync(process.execPath, ["--check", "server/qa.mjs"], {
    cwd,
    stdio: "ignore",
  });
}

async function activate(dir) {
  execFileSync(
    "/usr/bin/sudo",
    ["-n", "/usr/bin/systemctl", "restart", "pagos-qa.service"],
    { stdio: "ignore" },
  );
  const index = readFileSync(join(dir, "dist-qa/index.html"), "utf8");
  for (let i = 0; i < 20; i++) {
    await wait(500);
    try {
      const res = await fetch("http://127.0.0.1:5181/", {
        redirect: "error",
        signal: AbortSignal.timeout(1000),
      });
      if (res.ok && (await res.text()) === index) return;
    } catch {
      /* arranque en curso */
    }
  }
  throw Error();
}

export async function publish(source, root, restart = activate) {
  if (!source || !isAbsolute(source) || !lstatSync(source).isDirectory())
    throw Error();
  const current = join(root, "current");
  const point = (target) => {
    const link = join(root, "next-" + randomUUID());
    symlinkSync(target, link);
    renameSync(link, current);
  };
  let previous;
  try {
    previous = readlinkSync(current);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const digest = snapshot(source);
  const name = "release-" + digest;
  if (previous === name) return;
  const stage = mkdtempSync(join(root, "build-"));
  const release = join(root, name);
  try {
    if (snapshot(source, stage) !== digest) throw Error();
    console.log("Compilando pagos QA", digest.slice(0, 12));
    build(stage);
    const html = readFileSync(join(stage, "dist-qa/index.html"), "utf8");
    for (const ext of ["js", "css"]) {
      const asset = html.match(
        new RegExp("/assets/[a-zA-Z0-9_-]+[.]" + ext + '"'),
      )?.[0];
      if (
        !asset ||
        !lstatSync(join(stage, "dist-qa", asset.slice(0, -1))).isFile()
      )
        throw Error();
    }
    if (snapshot(source) !== digest) throw Error();
    rmSync(release, { recursive: true, force: true });
    mkdirSync(release, { mode: 0o750 });
    for (const part of ["dist-qa", "server"])
      renameSync(join(stage, part), join(release, part));
    point(name);
    try {
      await restart(release);
    } catch {
      if (previous) {
        point(previous);
        await restart(join(root, previous));
        console.error("Se recuperó la versión anterior.");
      } else rmSync(current);
      throw Error();
    }
    console.log("Pagos QA disponible", digest.slice(0, 12));
    for (const dir of readdirSync(root)) {
      if (
        /^release-[a-f0-9]{64}$/.test(dir) &&
        dir !== previous &&
        dir !== name
      )
        rmSync(join(root, dir), { recursive: true, force: true });
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await publish(process.env.FEROZO_SOURCE, "/var/lib/pagos-web");
  } catch {
    console.error(
      "No se completó la publicación. Revisar origen, versión de Node, compilación y servicio de pagos QA.",
    );
    process.exitCode = 1;
  }
}
