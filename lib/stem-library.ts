import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  orderBy,
  query,
} from "firebase/firestore"
import { ref, uploadBytes, getBlob, deleteObject } from "firebase/storage"
import { getFirebaseDb, getFirebaseStorage } from "./firebase"
import { cleanupUploadedPaths, isStorageObjectNotFound, stemStoragePath } from "./stem-library-helpers"
import { assemblePreparedPackage, validatePreparedMetadata, type PreparedSongMetadata } from "./prepared-package"

export interface StoredFileMeta {
  name: string
  path: string
  size: number
  contentType: string
}

export interface StemSetSummary {
  id: string
  name: string
  createdAt: number
  referenceName: string
  stemNames: string[]
  prepared: boolean
}

export interface LoadedStemSet {
  name: string
  referenceFile: File
  stemFiles: File[]
  metadataFile?: File
  metadata?: PreparedSongMetadata
}

interface StemSetDoc {
  name: string
  createdAt: number
  reference: StoredFileMeta
  stems: StoredFileMeta[]
  metadata?: StoredFileMeta
}

function notConfiguredError(): Error {
  return new Error("Firebase is not configured — see instruction.md")
}

export async function saveStemSet(
  name: string,
  referenceFile: File,
  stemFiles: File[],
  metadataFile?: File,
): Promise<string> {
  const db = getFirebaseDb()
  const storage = getFirebaseStorage()
  if (!db || !storage) throw notConfiguredError()

  const setId = doc(collection(db, "stemSets")).id
  const uploadedPaths: string[] = []

  try {
    const referencePath = `stem-sets/${setId}/reference/${referenceFile.name}`
    await uploadBytes(ref(storage, referencePath), referenceFile, {
      contentType: referenceFile.type,
    })
    uploadedPaths.push(referencePath)
    const referenceMeta: StoredFileMeta = {
      name: referenceFile.name,
      path: referencePath,
      size: referenceFile.size,
      contentType: referenceFile.type,
    }

    const stemMetas: StoredFileMeta[] = []
    for (const [index, stemFile] of stemFiles.entries()) {
      const stemPath = stemStoragePath(setId, index, stemFile.name)
      await uploadBytes(ref(storage, stemPath), stemFile, {
        contentType: stemFile.type,
      })
      uploadedPaths.push(stemPath)
      stemMetas.push({
        name: stemFile.name,
        path: stemPath,
        size: stemFile.size,
        contentType: stemFile.type,
      })
    }

    let metadataMeta: StoredFileMeta | undefined
    if (metadataFile) {
      // Reject invalid manifests before committing cloud state.
      validatePreparedMetadata(JSON.parse(await metadataFile.text()))
      const metadataPath = `stem-sets/${setId}/metadata/${metadataFile.name}`
      await uploadBytes(ref(storage, metadataPath), metadataFile, { contentType: metadataFile.type || "application/json" })
      uploadedPaths.push(metadataPath)
      metadataMeta = { name: metadataFile.name, path: metadataPath, size: metadataFile.size, contentType: metadataFile.type || "application/json" }
    }

    const setDoc_: StemSetDoc = {
      name,
      createdAt: Date.now(),
      reference: referenceMeta,
      stems: stemMetas,
      metadata: metadataMeta,
    }
    await setDoc(doc(db, "stemSets", setId), setDoc_)
  } catch (error) {
    const cleanupErrors = await cleanupUploadedPaths(uploadedPaths, async (path) => {
      await deleteObject(ref(storage, path))
    })
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        "Failed to save stem set and clean up all uploaded files",
      )
    }
    throw error
  }

  return setId
}

export async function listStemSets(): Promise<StemSetSummary[]> {
  const db = getFirebaseDb()
  if (!db) throw notConfiguredError()

  const snapshot = await getDocs(
    query(collection(db, "stemSets"), orderBy("createdAt", "desc"))
  )

  return snapshot.docs.map((docSnap) => {
    const data = docSnap.data() as StemSetDoc
    return {
      id: docSnap.id,
      name: data.name,
      createdAt: data.createdAt,
      referenceName: data.reference?.name ?? "",
      stemNames: (data.stems ?? []).map((stem) => stem.name),
      prepared: Boolean(data.metadata),
    }
  })
}

export async function loadStemSet(id: string): Promise<LoadedStemSet> {
  const db = getFirebaseDb()
  const storage = getFirebaseStorage()
  if (!db || !storage) throw notConfiguredError()

  const docSnap = await getDoc(doc(db, "stemSets", id))
  if (!docSnap.exists()) throw new Error(`Stem set not found: ${id}`)

  const data = docSnap.data() as StemSetDoc

  const referenceBlob = await getBlob(ref(storage, data.reference.path))
  const referenceFile = new File([referenceBlob], data.reference.name, {
    type: data.reference.contentType,
  })

  const stemFiles = await Promise.all(
    data.stems.map(async (stemMeta) => {
      const blob = await getBlob(ref(storage, stemMeta.path))
      return new File([blob], stemMeta.name, { type: stemMeta.contentType })
    })
  )

  let metadataFile: File | undefined
  let metadata: PreparedSongMetadata | undefined
  if (data.metadata) {
    const metadataBlob = await getBlob(ref(storage, data.metadata.path))
    metadataFile = new File([metadataBlob], data.metadata.name, { type: data.metadata.contentType })
    try {
      const files = new Map<string, File>([[referenceFile.name, referenceFile], ...stemFiles.map((file) => [file.name, file] as [string, File])])
      metadata = (await assemblePreparedPackage(metadataFile, files)).metadata
    }
    catch (error) { throw new Error(`Cloud session metadata is invalid: ${error instanceof Error ? error.message : "prepare and save the package again."}`) }
  }

  return {
    name: data.name,
    referenceFile,
    stemFiles,
    metadataFile,
    metadata,
  }
}

export async function deleteStemSet(id: string): Promise<void> {
  const db = getFirebaseDb()
  const storage = getFirebaseStorage()
  if (!db || !storage) throw notConfiguredError()

  const docSnap = await getDoc(doc(db, "stemSets", id))
  if (docSnap.exists()) {
    const data = docSnap.data() as StemSetDoc
    const paths = [data.reference?.path, data.metadata?.path, ...(data.stems ?? []).map((stem) => stem.path)].filter(
      (path): path is string => Boolean(path)
    )

    const deletionErrors = await cleanupUploadedPaths(paths, async (path) => {
      try {
        await deleteObject(ref(storage, path))
      } catch (error) {
        if (!isStorageObjectNotFound(error)) throw error
      }
    })
    if (deletionErrors.length > 0) {
      throw new AggregateError(deletionErrors, "Failed to delete all stem-set files")
    }
  }

  await deleteDoc(doc(db, "stemSets", id))
}
