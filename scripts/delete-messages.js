// Permanently deletes the messages of fires that have gone out, in the shared fire and in all
// groups. The fires and the events stay, so the metrics do not change. Safe to run repeatedly.
import { db } from './admin.js';

const DAY = 24 * 3600 * 1000;
const LOOK_BACK = 7 * DAY; // long enough to catch up if some runs are missed

const now = Date.now();
const fires = await db.collection('fires')
  .where('end', '>', new Date(now - LOOK_BACK))
  .where('end', '<=', new Date(now))
  .get();

for (const { ref } of fires.docs) {
  await db.recursiveDelete(ref.collection('messages'));
  await db.recursiveDelete(ref.collection('groups'));
}
console.log(`Poruke ugašenih vatri su obrisane (pregledano vatri: ${fires.size}).`);
process.exit();
