import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { spawnSync } from "node:child_process"

const projectRoot = resolve(import.meta.dirname, "..")
const prepare = join(projectRoot, "scripts", "prepare-mix.mjs")
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex")

test("prepares a verified calibrated package without changing the source", () => {
  const root = mkdtempSync(join(tmpdir(), "prepare-mix-test-"))
  const source = join(root, "source.wav")
  const destination = join(root, "drive")
  const fakeCli = join(root, "localmoises")
  const audio = spawnSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.2", "-y", source], { encoding: "utf8" })
  assert.equal(audio.status, 0, audio.stderr)
  const before = sha256(source)
  writeFileSync(fakeCli, `#!/usr/bin/env node
const { mkdirSync } = require('node:fs'); const { join } = require('node:path'); const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2); const source = args[1]; const out = args[args.indexOf('--out') + 1]; mkdirSync(out, { recursive: true });
const stems = {}; let index = 0; for (const role of ['vocals','drums','bass','guitar','piano','other']) { const path = join(out, role + '.wav'); execFileSync('ffmpeg', ['-nostdin','-loglevel','error','-i',source,'-filter:a','volume=' + (1 - index++ * 0.1),'-y',path]); stems[role] = path; }
process.stdout.write(JSON.stringify({ output: out, stems }));
`)
  chmodSync(fakeCli, 0o755)
  const result = spawnSync(process.execPath, [prepare, source, "--destination", destination, "--title", "Fixture Song", "--localmoises", fakeCli], { encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr)
  const output = JSON.parse(result.stdout)
  const metadata = JSON.parse(readFileSync(output.metadata, "utf8"))
  assert.ok(existsSync(output.zip) && statSync(output.zip).size > 0)
  assert.equal(sha256(source), before)
  assert.equal(metadata.measurement.method, "full-duration-rms-dbfs")
  assert.equal(metadata.defaultAnchorStemId, "other")
  assert.equal(metadata.stems.length, 6)
  assert.ok(new Set(metadata.stems.map((stem) => stem.targetGainDb)).size > 1)
  assert.ok(metadata.stems.every((stem) => stem.targetGainDb < metadata.calibration.faderMaxDb))
  assert.ok(metadata.stems.every((stem) => stem.playbackGainDb === -stem.targetGainDb))
  const retry = spawnSync(process.execPath, [prepare, source, "--destination", destination, "--title", "Fixture Song", "--localmoises", fakeCli, "--no-zip"], { encoding: "utf8" })
  assert.notEqual(retry.status, 0)
  assert.match(retry.stderr, /already contains Fixture-Song|already contains fixture-song/i)
})
