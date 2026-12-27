import { addDoc, collection, getDocs, limit, orderBy, query } from "firebase/firestore"
import { getFirebaseDb } from "./firebase"

export interface RemoteHighScore {
  score: number
  gameMode: string
  timestamp: number
  trackName: string
}

function notConfiguredError(): Error {
  return new Error("Firebase is not configured — see instruction.md")
}

export async function fetchRemoteHighScores(): Promise<RemoteHighScore[]> {
  const db = getFirebaseDb()
  if (!db) throw notConfiguredError()

  const snapshot = await getDocs(
    query(collection(db, "highScores"), orderBy("score", "desc"), limit(50))
  )

  const scores: RemoteHighScore[] = []
  for (const docSnap of snapshot.docs) {
    const data = docSnap.data()
    if (typeof data.score !== "number") continue

    scores.push({
      score: data.score,
      gameMode: typeof data.gameMode === "string" ? data.gameMode : "",
      timestamp: typeof data.timestamp === "number" ? data.timestamp : 0,
      trackName: typeof data.trackName === "string" ? data.trackName : "",
    })
  }

  return scores
}

export async function saveRemoteHighScore(entry: RemoteHighScore): Promise<void> {
  const db = getFirebaseDb()
  if (!db) throw notConfiguredError()

  await addDoc(collection(db, "highScores"), entry)
}
