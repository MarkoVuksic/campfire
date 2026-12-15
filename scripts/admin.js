// Shared connection to Firestore with administrator rights.
import { readFileSync } from 'node:fs';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const KEY_FILE = new URL('../serviceAccountKey.json', import.meta.url);

function options() {
  if (process.env.FIRESTORE_EMULATOR_HOST) return { projectId: 'demo-campfire' };
  try {
    return { credential: cert(JSON.parse(readFileSync(KEY_FILE, 'utf8'))) };
  } catch (error) {
    console.error(`Ne mogu pročitati servisni ključ serviceAccountKey.json: ${error.message}`);
    process.exit(1);
  }
}

initializeApp(options());
export const db = getFirestore();
