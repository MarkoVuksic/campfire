// Notifies all registered devices when a fire starts. It is meant to be run regularly: it
// waits for a fire that is about to start and does nothing if there is none. The output never
// mentions times or topics, because the logs of a public repository are public.
import { FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { db } from './admin.js';

const MINUTE = 60 * 1000;
const LOOK_AHEAD = 40 * MINUTE; // longer than the gap between two runs, so no fire is missed
const LATEST = 60 * MINUTE;     // a later notification would not make sense any more
const BATCH = 500;              // the most devices Firebase accepts in one request

async function findFire() {
  const now = Date.now();
  const fires = await db.collection('fires')
    .where('start', '>=', new Date(now - LATEST))
    .where('start', '<=', new Date(now + LOOK_AHEAD))
    .get();
  const sent = await Promise.all(fires.docs.map(({ id }) => db.doc(`notifications/${id}`).get()));
  return fires.docs.find((_, index) => !sent[index].exists);
}

// create() succeeds only once, so two runs at the same time cannot notify people twice.
async function claim(fireId) {
  try {
    await db.doc(`notifications/${fireId}`).create({ at: FieldValue.serverTimestamp() });
    return true;
  } catch (error) {
    if (error.code === 6) return false;
    throw error;
  }
}

async function send(end) {
  const devices = (await db.collection('pushTokens').get()).docs;
  let delivered = 0;
  for (let i = 0; i < devices.length; i += BATCH) {
    const part = devices.slice(i, i + BATCH);
    const { responses } = await getMessaging().sendEachForMulticast({
      tokens: part.map(({ id }) => id),
      notification: { title: 'Vatra je upaljena!', body: 'Gori samo dva sata. Pridruži se!' },
      webpush: { headers: { Urgency: 'high', TTL: String(Math.max(0, Math.round((end - Date.now()) / 1000))) } },
    });
    for (const [index, { success, error }] of responses.entries()) {
      if (success) delivered += 1;
      // The app was removed or notifications were turned off on that device.
      else if (error.code === 'messaging/registration-token-not-registered') await part[index].ref.delete();
      else console.error(`Greška pri slanju: ${error.code}`);
    }
  }
  console.log(`Obavijest poslana na ${delivered} od ${devices.length} uređaja.`);
}

const found = await findFire();
if (!found) {
  console.log('Nema obavijesti za slanje.');
} else {
  console.log('Provjera u tijeku.');
  await new Promise((resolve) => { setTimeout(resolve, Math.max(0, found.data().start.toMillis() - Date.now())); });
  // Read it again: the schedule may have been changed while waiting.
  const fire = (await found.ref.get()).data();
  if (!fire || fire.start.toMillis() > Date.now() + 5000) console.log('Raspored je promijenjen.');
  else if (await claim(found.id)) await send(fire.end.toMillis());
  else console.log('Obavijest je već poslana.');
}
process.exit();
