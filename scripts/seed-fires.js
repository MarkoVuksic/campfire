// Creates the fire schedule. Run without arguments to see the usage.
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Timestamp } from 'firebase-admin/firestore';

const USAGE = `Upotreba:
  node scripts/seed-fires.js --od 2027-01-11 --dana 5 --teme scripts/teme.txt [--sati 16-22]

  --od     datum prve vatre (GGGG-MM-DD)
  --dana   broj dana
  --teme   tekstualna datoteka s jednom temom po retku
  --sati   raspon u kojem se vatra može upaliti (zadano 16-22)`;

const FIRE_MS = 2 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

function fail(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(1);
}

function readArguments() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        od: { type: 'string' },
        dana: { type: 'string' },
        teme: { type: 'string' },
        sati: { type: 'string', default: '16-22' },
      },
    }));
  } catch (error) {
    fail(error.message);
  }
  const { od, teme } = values;
  const days = Number(values.dana);
  const firstDay = Date.parse(`${od}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(od ?? '') || Number.isNaN(firstDay)
    || new Date(firstDay).toISOString().slice(0, 10) !== od) fail('Neispravan datum --od.');
  if (!Number.isInteger(days) || days < 1) fail('Neispravan broj dana --dana.');
  const [, from, to] = (values.sati.match(/^(\d{1,2})-(\d{1,2})$/) ?? []).map(Number);
  // The app looks a fire up by today's date, so it has to end by midnight.
  if (!(from < to && to <= 22)) fail('Neispravan raspon --sati. Vatra se mora upaliti najkasnije u 22 h.');

  let topics;
  try {
    topics = readFileSync(teme, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch {
    fail('Ne mogu pročitati datoteku --teme.');
  }
  topics = [...new Set(topics)];
  if (topics.length < days) fail(`Premalo tema: potrebno ih je ${days}, a u datoteci ih je ${topics.length}.`);
  return { firstDay, days, from, to, topics };
}

const zagreb = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zagreb', dateStyle: 'short', timeStyle: 'short',
});

// Zagreb is at UTC+1 or UTC+2: use the offset that gives back the wanted local time.
function zagrebTime(date, minutes) {
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return ['+01:00', '+02:00']
    .map((offset) => new Date(`${date}T${time}:00${offset}`))
    .find((candidate) => zagreb.format(candidate) === `${date} ${time}`);
}

const { firstDay, days, from, to, topics } = readArguments();
const { db } = await import('./admin.js');

const fires = Array.from({ length: days }, (_, day) => {
  const date = new Date(firstDay + day * DAY_MS).toISOString().slice(0, 10);
  const start = zagrebTime(date, randomInt(from * 60, to * 60 + 1));
  const [topic] = topics.splice(randomInt(topics.length), 1);
  return { date, start, end: new Date(start.getTime() + FIRE_MS), topic };
});

const batch = db.batch();
for (const { date, start, end, topic } of fires) {
  // create() fails if the fire exists, so an already announced schedule is never overwritten.
  batch.create(db.doc(`fires/${date}`), {
    start: Timestamp.fromDate(start), end: Timestamp.fromDate(end), topic,
  });
}
try {
  await batch.commit();
} catch (error) {
  console.error(error.code === 6
    ? 'Za neki od tih datuma vatra već postoji. Ništa nije upisano.'
    : `Upis nije uspio: ${error.message}`);
  process.exit(1);
}

console.log('Raspored je upisan. Vremena su u zoni Europe/Zagreb.');
console.table(fires.map(({ date, start, end, topic }) => ({
  Datum: date, Početak: zagreb.format(start).slice(-5), Kraj: zagreb.format(end).slice(-5), Tema: topic,
})));
