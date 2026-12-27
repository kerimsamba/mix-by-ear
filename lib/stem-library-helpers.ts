export function stemStoragePath(setId: string, index: number, name: string): string {
  return `stem-sets/${setId}/stems/${index}-${name}`
}

export function isStorageObjectNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "storage/object-not-found"
  )
}

export async function cleanupUploadedPaths(
  paths: string[],
  remove: (path: string) => Promise<void>,
): Promise<unknown[]> {
  const results = await Promise.allSettled(paths.map((path) => remove(path)))
  return results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []))
}
