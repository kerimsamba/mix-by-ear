import { unzip } from "fflate"

export const PREPARED_PACKAGE_KIND = "mixing-game-prepared-song" as const
export const PREPARED_PACKAGE_VERSION = 1 as const
export const PREPARED_METADATA_NAME = "mixing-game-song.v1.json"

export type PreparedStem = {
  id: string
  name: string
  role: string
  path: string
  sha256: string
  bytes: number
  rmsDbfs: number | null
  silent: boolean
  targetGainDb: number
  playbackGainDb: number
}

export type PreparedSongMetadata = {
  kind: typeof PREPARED_PACKAGE_KIND
  schemaVersion: typeof PREPARED_PACKAGE_VERSION
  songId: string
  title: string
  createdAt: string
  source: { name: string; sha256: string }
  measurement: {
    method: "full-duration-rms-dbfs"
    implementation: string
    silentThresholdDbfs: number
  }
  calibration: {
    faderMinDb: number
    faderMaxDb: number
    sharedOutputAttenuationDb: number
  }
  reference: { path: string; sha256: string; bytes: number }
  stems: PreparedStem[]
  defaultAnchorStemId: string | null
}

export type PreparedPackageFiles = {
  name: string
  stemFiles: File[]
  referenceFile: File
  metadataFile: File
  metadata: PreparedSongMetadata
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value))
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
const sha256Pattern = /^[a-f0-9]{64}$/

function actionable(message: string): Error {
  return new Error(`Invalid prepared-song metadata: ${message}`)
}

export function validatePreparedMetadata(value: unknown): PreparedSongMetadata {
  if (!isRecord(value)) throw actionable("the JSON root must be an object.")
  if (value.kind !== PREPARED_PACKAGE_KIND) throw actionable(`kind must be “${PREPARED_PACKAGE_KIND}”.`)
  if (value.schemaVersion !== PREPARED_PACKAGE_VERSION) throw actionable(`schemaVersion must be ${PREPARED_PACKAGE_VERSION}.`)
  if (typeof value.songId !== "string" || !value.songId.trim()) throw actionable("songId is missing.")
  if (typeof value.title !== "string" || !value.title.trim()) throw actionable("title is missing.")
  if (typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt))) throw actionable("createdAt must be an ISO date.")
  if (!isRecord(value.source) || typeof value.source.name !== "string" || !sha256Pattern.test(String(value.source.sha256))) throw actionable("source name or SHA-256 is invalid.")
  if (!isRecord(value.measurement) || value.measurement.method !== "full-duration-rms-dbfs" || typeof value.measurement.implementation !== "string" || !finite(value.measurement.silentThresholdDbfs)) throw actionable("measurement details are incomplete.")
  if (!isRecord(value.calibration) || !finite(value.calibration.faderMinDb) || !finite(value.calibration.faderMaxDb) || !finite(value.calibration.sharedOutputAttenuationDb) || value.calibration.faderMinDb >= value.calibration.faderMaxDb || value.calibration.faderMaxDb > 24 || value.calibration.sharedOutputAttenuationDb > 0) throw actionable("playback calibration is invalid.")
  const calibration = value.calibration as PreparedSongMetadata["calibration"]
  if (!isRecord(value.reference) || typeof value.reference.path !== "string" || !sha256Pattern.test(String(value.reference.sha256)) || !finite(value.reference.bytes) || value.reference.bytes <= 0) throw actionable("reference identity is invalid.")
  if (!Array.isArray(value.stems) || !value.stems.length) throw actionable("at least one stem is required.")
  const ids = new Set<string>()
  const paths = new Set<string>()
  const stems = value.stems.map((candidate, index): PreparedStem => {
    if (!isRecord(candidate)) throw actionable(`stem ${index + 1} must be an object.`)
    if (typeof candidate.id !== "string" || !candidate.id.trim() || ids.has(candidate.id)) throw actionable(`stem ${index + 1} has a missing or duplicate id.`)
    if (typeof candidate.name !== "string" || !candidate.name.trim() || typeof candidate.role !== "string" || !candidate.role.trim()) throw actionable(`stem ${index + 1} needs a name and role.`)
    if (typeof candidate.path !== "string" || !candidate.path.trim() || paths.has(candidate.path)) throw actionable(`stem ${index + 1} has a missing or duplicate path.`)
    if (!sha256Pattern.test(String(candidate.sha256)) || !finite(candidate.bytes) || candidate.bytes <= 0) throw actionable(`stem ${index + 1} has an invalid file identity.`)
    if (typeof candidate.silent !== "boolean" || (candidate.rmsDbfs !== null && !finite(candidate.rmsDbfs)) || !finite(candidate.targetGainDb) || !finite(candidate.playbackGainDb)) throw actionable(`stem ${index + 1} has invalid measurement or gain values.`)
    if (!candidate.silent && (candidate.targetGainDb <= calibration.faderMinDb || candidate.targetGainDb > calibration.faderMaxDb)) throw actionable(`stem ${index + 1} target is outside the calibrated fader range.`)
    ids.add(candidate.id)
    paths.add(candidate.path)
    return candidate as PreparedStem
  })
  if (value.defaultAnchorStemId !== null && (typeof value.defaultAnchorStemId !== "string" || !ids.has(value.defaultAnchorStemId))) throw actionable("defaultAnchorStemId does not identify a stem.")
  return { ...value, stems } as PreparedSongMetadata
}

const normalizedPath = (path: string) => path.replace(/^\.\//, "").replace(/\\/g, "/")
const basename = (path: string) => normalizedPath(path).split("/").pop() || path

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function findFile(files: Map<string, File>, expectedPath: string): File | undefined {
  const normalized = normalizedPath(expectedPath)
  if (files.has(normalized)) return files.get(normalized)
  const matches = [...files.entries()].filter(([path]) => basename(path) === basename(normalized))
  return matches.length === 1 ? matches[0][1] : undefined
}

async function verifyFile(file: File | undefined, expected: { path: string; sha256: string; bytes: number }, label: string): Promise<File> {
  if (!file) throw actionable(`${label} “${expected.path}” is missing from the selected package.`)
  if (file.size !== expected.bytes) throw actionable(`${label} “${expected.path}” has the wrong size; prepare or copy the package again.`)
  if (await sha256(file) !== expected.sha256) throw actionable(`${label} “${expected.path}” failed its SHA-256 check; prepare or copy the package again.`)
  return file
}

export async function assemblePreparedPackage(metadataFile: File, availableFiles: Map<string, File>): Promise<PreparedPackageFiles> {
  let parsed: unknown
  try { parsed = JSON.parse(await metadataFile.text()) } catch { throw actionable(`${metadataFile.name} is not valid JSON.`) }
  const metadata = validatePreparedMetadata(parsed)
  const referenceFile = await verifyFile(findFile(availableFiles, metadata.reference.path), metadata.reference, "reference")
  const stemFiles: File[] = []
  for (const stem of metadata.stems) stemFiles.push(await verifyFile(findFile(availableFiles, stem.path), stem, `stem ${stem.name}`))
  return { name: metadata.title, stemFiles, referenceFile, metadataFile, metadata }
}

function unzipFiles(zipFile: File): Promise<Map<string, File>> {
  return new Promise(async (resolve, reject) => {
    try {
      const bytes = new Uint8Array(await zipFile.arrayBuffer())
      unzip(bytes, (error, entries) => {
        if (error) { reject(actionable(`${zipFile.name} could not be opened as a ZIP.`)); return }
        const files = new Map<string, File>()
        for (const [path, contents] of Object.entries(entries)) {
          if (path.endsWith("/")) continue
          files.set(normalizedPath(path), new File([contents as BlobPart], basename(path)))
        }
        resolve(files)
      })
    } catch { reject(actionable(`${zipFile.name} could not be read.`)) }
  })
}

export async function importPreparedSelection(selected: File[]): Promise<PreparedPackageFiles | null> {
  const zipFiles = selected.filter((file) => /\.zip$/i.test(file.name))
  if (zipFiles.length) {
    if (selected.length !== 1 || zipFiles.length !== 1) throw actionable("select one complete ZIP by itself.")
    const files = await unzipFiles(zipFiles[0])
    const metadataCandidates = [...files.entries()].filter(([path]) => basename(path) === PREPARED_METADATA_NAME)
    if (metadataCandidates.length !== 1) throw actionable(`the ZIP must contain exactly one ${PREPARED_METADATA_NAME}.`)
    return assemblePreparedPackage(metadataCandidates[0][1], files)
  }
  const metadataCandidates = selected.filter((file) => file.name === PREPARED_METADATA_NAME)
  if (!metadataCandidates.length) return null
  if (metadataCandidates.length !== 1) throw actionable(`select exactly one ${PREPARED_METADATA_NAME}.`)
  const files = new Map(selected.filter((file) => file !== metadataCandidates[0]).map((file) => [normalizedPath((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name), file]))
  return assemblePreparedPackage(metadataCandidates[0], files)
}

export const dbToGain = (db: number) => Math.pow(10, db / 20)

export function faderPositionToDb(position: number, metadata: PreparedSongMetadata): number | null {
  if (!Number.isFinite(position) || position <= 0) return null
  const { faderMinDb, faderMaxDb } = metadata.calibration
  return faderMinDb + Math.min(1, position) * (faderMaxDb - faderMinDb)
}

export function dbToFaderPosition(db: number, metadata: PreparedSongMetadata): number {
  const { faderMinDb, faderMaxDb } = metadata.calibration
  return Math.max(0, Math.min(1, (db - faderMinDb) / (faderMaxDb - faderMinDb)))
}
