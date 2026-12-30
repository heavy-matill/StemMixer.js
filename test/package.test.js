import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

test("library build exposes JavaScript, declarations, and optional CSS", async () => {
  const vite = fileURLToPath(new URL("../node_modules/vite/bin/vite.js", import.meta.url));
  const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
  execFileSync(process.execPath, [vite, "build", "--config", "vite.lib.config.ts"], { cwd: root });
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], { cwd: root });

  const packageInfo = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.notEqual(packageInfo.private, true);
  const library = await import("stemmixer.js");
  assert.equal(typeof library.AudioMixer, "function");
  assert.equal(typeof library.mountStyledControls, "function");
  assert.match(await readFile(new URL("../lib/index.d.ts", import.meta.url), "utf8"), /audio-mixer\.js/);
  assert.match(await readFile(new URL("../lib/styled-controls.d.ts", import.meta.url), "utf8"), /audio-mixer\.js/);
  const css = createRequire(import.meta.url).resolve("stemmixer.js/styled-controls.css");
  assert.match(await readFile(css, "utf8"), /sm-controls/);
  const consumer = fileURLToPath(new URL("../fixtures/package-consumer.ts", import.meta.url));
  execFileSync(process.execPath, [
    tsc, "--noEmit", "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext",
    "--lib", "ES2022,DOM", "--strict", "--noUncheckedSideEffectImports", consumer,
  ], { cwd: root });
});
