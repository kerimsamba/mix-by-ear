import { expect, test } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import ts from "typescript"

type FakeState = {
  uploads: string[]
  deleted: string[]
  blobs: Map<string, Blob>
  docData: Record<string, unknown> | null
  setDocCalls: number
  deleteDocCalls: number
  failUploadAt?: number
  failSetDoc?: boolean
  deleteErrors: Map<string, unknown>
}

function loadStemLibrary(state: FakeState) {
  const firestore = {
    collection: (_db: unknown, name: string) => ({ name }),
    doc: (...args: unknown[]) =>
      args.length === 1 ? { id: "set-1" } : { path: `${(args[1] as string)}/${args[2] ?? ""}` },
    getDoc: async () => ({ exists: () => state.docData !== null, data: () => state.docData }),
    getDocs: async () => ({ docs: [] }),
    setDoc: async (_ref: unknown, data: Record<string, unknown>) => {
      state.setDocCalls += 1
      if (state.failSetDoc) throw new Error("metadata write failed")
      state.docData = data
    },
    deleteDoc: async () => {
      state.deleteDocCalls += 1
      state.docData = null
    },
    orderBy: () => ({}),
    query: () => ({}),
  }
  const storage = {
    ref: (_storage: unknown, storagePath: string) => ({ path: storagePath }),
    uploadBytes: async (storageRef: { path: string }, uploadedFile: File) => {
      if (state.failUploadAt !== undefined && state.uploads.length === state.failUploadAt) {
        throw new Error("upload failed")
      }
      state.uploads.push(storageRef.path)
      state.blobs.set(storageRef.path, new Blob([await uploadedFile.arrayBuffer()], { type: uploadedFile.type }))
    },
    getBlob: async (storageRef: { path: string }) => {
      const blob = state.blobs.get(storageRef.path)
      if (!blob) throw { code: "storage/object-not-found" }
      return blob
    },
    deleteObject: async (storageRef: { path: string }) => {
      const error = state.deleteErrors.get(storageRef.path)
      if (error) throw error
      state.deleted.push(storageRef.path)
      state.blobs.delete(storageRef.path)
    },
  }
  const compile = (file: string) =>
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      fileName: file,
    }).outputText
  const helperFile = path.resolve(__dirname, "../lib/stem-library-helpers.ts")
  const libraryFile = path.resolve(__dirname, "../lib/stem-library.ts")
  const helperModule = { exports: {} as Record<string, unknown> }
  new Function("require", "module", "exports", compile(helperFile))(() => ({}), helperModule, helperModule.exports)
  const libraryModule = { exports: {} as Record<string, unknown> }
  const requireFake = (request: string) => {
    if (request === "firebase/firestore") return firestore
    if (request === "firebase/storage") return storage
    if (request === "./firebase") return { getFirebaseDb: () => ({}), getFirebaseStorage: () => ({}) }
    if (request === "./stem-library-helpers") return helperModule.exports
    if (request === "./prepared-package") return {
      validatePreparedMetadata: (value: unknown) => value,
      assemblePreparedPackage: async () => ({ metadata: {} }),
    }
    throw new Error(`Unexpected import: ${request}`)
  }
  new Function("require", "module", "exports", compile(libraryFile))(
    requireFake,
    libraryModule,
    libraryModule.exports,
  )
  return libraryModule.exports as typeof import("../lib/stem-library")
}

function newState(): FakeState {
  return { uploads: [], deleted: [], blobs: new Map(), docData: null, setDocCalls: 0, deleteDocCalls: 0, deleteErrors: new Map() }
}

const file = (name: string, contents: string) => new File([contents], name, { type: "audio/wav" })

test.describe("Stem library persistence", () => {
  test("round-trips duplicate stem names through unique paths", async () => {
    const state = newState()
    const library = loadStemLibrary(state)
    await library.saveStemSet("Set", file("ref.wav", "ref"), [file("stem.wav", "one"), file("stem.wav", "two")])
    expect(state.uploads).toHaveLength(3)
    expect(state.uploads[1]).not.toBe(state.uploads[2])
    const loaded = await library.loadStemSet("set-1")
    expect(await loaded.stemFiles[0].text()).toBe("one")
    expect(await loaded.stemFiles[1].text()).toBe("two")
  })

  test("preserves prepared metadata through cloud save and load", async () => {
    const state = newState()
    const library = loadStemLibrary(state)
    const metadata = new File(["{}"], "mixing-game-song.v1.json", { type: "application/json" })
    await library.saveStemSet("Prepared", file("ref.wav", "ref"), [file("stem.wav", "one")], metadata)
    expect(state.uploads).toHaveLength(3)
    expect(state.uploads[2]).toContain("/metadata/")
    const loaded = await library.loadStemSet("set-1")
    expect(loaded.metadataFile?.name).toBe("mixing-game-song.v1.json")
  })

  test("cleans completed uploads after a later upload failure", async () => {
    const state = newState()
    state.failUploadAt = 1
    const library = loadStemLibrary(state)
    await expect(library.saveStemSet("Set", file("ref.wav", "ref"), [file("stem.wav", "one")])).rejects.toThrow("upload failed")
    expect(state.deleted).toEqual([state.uploads[0]])
    expect(state.setDocCalls).toBe(0)
  })

  test("cleans completed uploads after metadata failure", async () => {
    const state = newState()
    state.failSetDoc = true
    const library = loadStemLibrary(state)
    await expect(library.saveStemSet("Set", file("ref.wav", "ref"), [file("stem.wav", "one")])).rejects.toThrow("metadata write failed")
    expect(state.deleted).toEqual(state.uploads)
  })

  test("retains metadata when storage deletion fails", async () => {
    const state = newState()
    const library = loadStemLibrary(state)
    await library.saveStemSet("Set", file("ref.wav", "ref"), [file("stem.wav", "one")])
    state.deleteErrors.set(state.uploads[0], { code: "storage/unauthorized" })
    await expect(library.deleteStemSet("set-1")).rejects.toThrow("Failed to delete all stem-set files")
    expect(state.deleteDocCalls).toBe(0)
    expect(state.docData).not.toBeNull()
  })

  test("allows deletion when storage objects are already missing", async () => {
    const state = newState()
    const library = loadStemLibrary(state)
    await library.saveStemSet("Set", file("ref.wav", "ref"), [file("stem.wav", "one")])
    state.deleteErrors = new Map(state.uploads.map((storagePath) => [storagePath, { code: "storage/object-not-found" }]))
    await library.deleteStemSet("set-1")
    expect(state.deleteDocCalls).toBe(1)
    expect(state.docData).toBeNull()
  })
})
