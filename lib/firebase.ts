import { initializeApp, getApps, FirebaseApp } from "firebase/app"
import { getFirestore, Firestore } from "firebase/firestore"
import { getStorage, FirebaseStorage } from "firebase/storage"

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
}

let cachedApp: FirebaseApp | null = null
let cachedDb: Firestore | null = null
let cachedStorage: FirebaseStorage | null = null

export function isFirebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.projectId &&
      firebaseConfig.storageBucket &&
      firebaseConfig.appId
  )
}

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured()) return null
  if (cachedApp) return cachedApp

  cachedApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig)
  return cachedApp
}

export function getFirebaseDb(): Firestore | null {
  if (!isFirebaseConfigured()) return null
  if (cachedDb) return cachedDb

  const app = getFirebaseApp()
  if (!app) return null

  cachedDb = getFirestore(app)
  return cachedDb
}

export function getFirebaseStorage(): FirebaseStorage | null {
  if (!isFirebaseConfigured()) return null
  if (cachedStorage) return cachedStorage

  const app = getFirebaseApp()
  if (!app) return null

  cachedStorage = getStorage(app)
  return cachedStorage
}
