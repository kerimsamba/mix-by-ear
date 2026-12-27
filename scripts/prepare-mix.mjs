#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto"
import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, extname, join, resolve } from "node:path"
import { tmpdir } from "node:os"

const metadataName = "mixing-game-song.v1.json"
const defaultLocalMoises = "localmoises"

function usage(message) {
  if (message) console.error(`Error: ${message}\n`)
  console.error("Usage: pnpm prepare:mix -- <audio-file> --destination <Drive folder> [--title <title>] [--no-zip]")
  process.exit(message ? 2 : 0)
}

function parseArgs(argv) {
  const options = { source: "", destination: process.env.MIXING_GAME_DRIVE_DESTINATION || "", title: "", zip: true, localMoises: process.env.LOCALMOISES_CLI || defaultLocalMoises }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === "--") continue
    if (!arg.startsWith("-") && !options.source) options.source = arg
    else if (arg === "--destination") options.destination = argv[++index] || ""
    else if (arg === "--title") options.title = argv[++index] || ""
    else if (arg === "--localmoises") options.localMoises = argv[++index] || ""
    else if (arg === "--no-zip") options.zip = false
    else if (arg === "--help" || arg === "-h") usage()
    else usage(`Unknown argument: ${arg}`)
  }
  if (!options.source) usage("Choose a source audio file.")
  if (!options.destination) usage("Set --destination or MIXING_GAME_DRIVE_DESTINATION.")
  return options
}

const safeSlug = (value) => value.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "prepared-song"
const round = (value) => Math.round(value * 1000) / 1000
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex")

function measureRmsDbfs(path) {
  const result = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-i", path, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`ffmpeg could not decode ${basename(path)}.\n${result.stderr.trim()}`)
  const matches = [...result.stderr.matchAll(/mean_volume:\s*(-?inf|-?\d+(?:\.\d+)?)\s*dB/gi)]
  if (!matches.length) throw new Error(`ffmpeg did not report a full-duration RMS level for ${basename(path)}.`)
  return matches.at(-1)[1].toLowerCase().includes("inf") ? null : Number(matches.at(-1)[1])
}

function verifyAudio(path) {
  const output = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,duration,sample_rate", "-of", "json", path], { encoding: "utf8" })
  const data = JSON.parse(output)
  const audio = data.streams?.find((stream) => stream.codec_type === "audio")
  if (!audio || !(Number(audio.duration) > 0) || !(Number(audio.sample_rate) > 0)) throw new Error(`${basename(path)} is not a non-empty decodable audio file.`)
}

function makeZip(folder, zipPath) {
  if (process.platform === "darwin") execFileSync("/usr/bin/ditto", ["-c", "-k", "--keepParent", folder, zipPath], { stdio: "inherit" })
  else execFileSync("zip", ["-q", "-r", zipPath, basename(folder)], { cwd: dirname(folder), stdio: "inherit" })
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const source = resolve(options.source)
  const destination = resolve(options.destination)
  if (!existsSync(source) || !statSync(source).isFile()) usage(`Source file not found: ${source}`)
  if (options.localMoises !== defaultLocalMoises && !existsSync(options.localMoises)) usage(`LocalMoises CLI not found: ${options.localMoises}`)
  mkdirSync(destination, { recursive: true })
  const title = options.title.trim() || basename(source, extname(source)).replace(/[_-]+/g, " ")
  const folderName = safeSlug(title)
  const finalFolder = join(destination, folderName)
  const finalZip = join(destination, `${folderName}.mixing-game.zip`)
  if (existsSync(finalFolder) || (options.zip && existsSync(finalZip))) usage(`Destination already contains ${folderName}; choose a new title or move the existing prepared package.`)

  const temporaryRoot = mkdtempSync(join(tmpdir(), "mixing-game-prepare-"))
  const separationDir = join(temporaryRoot, "separation")
  const packageDir = join(temporaryRoot, folderName)
  try {
    const result = spawnSync(options.localMoises, ["separate", source, "--six", "--out", separationDir, "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })
    if (result.error?.code === "ENOENT") throw new Error("Install localmoises on PATH or pass --localmoises /path/to/cli")
    if (result.status !== 0) throw new Error(`LocalMoises exited with status ${result.status ?? "unknown"}. No package was published.`)
    let separation
    try { separation = JSON.parse(result.stdout) } catch { throw new Error("LocalMoises completed without valid JSON output. No package was published.") }
    const expectedRoles = ["vocals", "drums", "bass", "guitar", "piano", "other"]
    if (!separation.stems || expectedRoles.some((role) => typeof separation.stems[role] !== "string")) throw new Error("LocalMoises did not return all six expected stems. No package was published.")

    mkdirSync(join(packageDir, "reference"), { recursive: true })
    mkdirSync(join(packageDir, "stems"), { recursive: true })
    const referenceName = `reference${extname(source).toLowerCase() || ".wav"}`
    const referencePath = join(packageDir, "reference", referenceName)
    copyFileSync(source, referencePath)
    verifyAudio(referencePath)

    const measurements = expectedRoles.map((role) => {
      const input = resolve(separation.stems[role])
      if (!existsSync(input)) throw new Error(`LocalMoises output is missing ${role}.wav. No package was published.`)
      verifyAudio(input)
      return { role, input, rmsDbfs: measureRmsDbfs(input) }
    })
    const silentThresholdDbfs = -80
    const audible = measurements.filter((stem) => stem.rmsDbfs !== null && stem.rmsDbfs > silentThresholdDbfs)
    if (!audible.length) throw new Error("All separated stems measured silent. No package was published.")
    const loudestRms = Math.max(...audible.map((stem) => stem.rmsDbfs))
    const targetTopDb = -6
    const targetLevels = audible.map((stem) => stem.rmsDbfs - loudestRms + targetTopDb)
    const faderMinDb = Math.min(-60, Math.floor(Math.min(...targetLevels) - 6))

    const stems = measurements.map((stem) => {
      const filename = `${stem.role}.wav`
      const output = join(packageDir, "stems", filename)
      copyFileSync(stem.input, output)
      const silent = stem.rmsDbfs === null || stem.rmsDbfs <= silentThresholdDbfs
      const targetGainDb = silent ? targetTopDb : stem.rmsDbfs - loudestRms + targetTopDb
      return {
        id: stem.role,
        name: stem.role[0].toUpperCase() + stem.role.slice(1),
        role: stem.role,
        path: `stems/${filename}`,
        sha256: sha256(output),
        bytes: statSync(output).size,
        rmsDbfs: stem.rmsDbfs,
        silent,
        targetGainDb: round(targetGainDb),
        playbackGainDb: round(-targetGainDb),
      }
    })
    const sourceHash = sha256(source)
    const metadata = {
      kind: "mixing-game-prepared-song",
      schemaVersion: 1,
      songId: `${safeSlug(title)}-${sourceHash.slice(0, 12)}`,
      title,
      createdAt: new Date().toISOString(),
      source: { name: basename(source), sha256: sourceHash },
      measurement: { method: "full-duration-rms-dbfs", implementation: "ffmpeg volumedetect mean_volume over the complete decoded stream", silentThresholdDbfs },
      calibration: { faderMinDb, faderMaxDb: 12, sharedOutputAttenuationDb: -12 },
      reference: { path: `reference/${referenceName}`, sha256: sha256(referencePath), bytes: statSync(referencePath).size },
      stems,
      defaultAnchorStemId: stems.find((stem) => stem.role === "other" && !stem.silent)?.id ?? null,
    }
    writeFileSync(join(packageDir, metadataName), `${JSON.stringify(metadata, null, 2)}\n`, "utf8")

    // Re-read every published identity before the atomic folder copy.
    if (sha256(referencePath) !== metadata.reference.sha256 || stems.some((stem) => sha256(join(packageDir, stem.path)) !== stem.sha256)) throw new Error("Package verification failed before publication.")
    const stagingDestination = join(destination, `.${folderName}.partial-${randomUUID()}`)
    cpSync(packageDir, stagingDestination, { recursive: true, errorOnExist: true })
    renameSync(stagingDestination, finalFolder)
    if (options.zip) makeZip(finalFolder, finalZip)
    console.log(JSON.stringify({ folder: finalFolder, zip: options.zip ? finalZip : null, metadata: join(finalFolder, metadataName), stems: stems.length }, null, 2))
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true })
  }
}

try { main() } catch (error) { console.error(`Preparation failed: ${error instanceof Error ? error.message : String(error)}`); process.exit(1) }
