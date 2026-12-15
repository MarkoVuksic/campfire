// Exports experiment metrics to metrike-vatre.csv and metrike-zadrzavanje.csv.
import { writeFileSync } from 'node:fs';
import { db } from './admin.js';

const MINUTE = 60 * 1000;
const FIRST_MINUTES = 15;

const zagreb = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zagreb', dateStyle: 'short', timeStyle: 'short',
});
const day = (ms) => zagreb.format(ms).slice(0, 10);

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.floor(middle)] + sorted[Math.ceil(middle) - 1]) / 2;
};
const ratio = (part, whole) => (whole ? part / whole : null);
const sum = (values) => values.reduce((total, value) => total + value, 0);

// Semicolons, decimal commas and a BOM, so that Croatian Excel opens the file correctly.
function cell(value) {
  if (value === null) return '';
  if (typeof value === 'number') return String(Number(value.toFixed(3))).replace('.', ',');
  return /[";\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}
function writeCsv(file, header, rows) {
  const lines = [header, ...rows].map((row) => row.map(cell).join(';'));
  writeFileSync(file, `\uFEFF${lines.join('\r\n')}\r\n`);
  console.log(`Zapisano: ${file} (redaka: ${rows.length})`);
}

function fireRow(fire, users, events) {
  const start = fire.start.toMillis();
  const end = fire.end.toMillis();
  const during = events.filter(({ at }) => at >= start && at < end);
  const participants = users.filter((createdAt) => createdAt < end).length;

  const messages = during.filter(({ type }) => type === 'message_sent');
  const perWriter = Map.groupBy(messages, ({ uid }) => uid);
  const counts = [...perWriter.values()].map((own) => own.length).sort((a, b) => b - a);
  const firstMessage = [...perWriter.values()]
    .map((own) => (Math.min(...own.map(({ at }) => at)) - start) / MINUTE);
  const topCount = Math.max(2, Math.ceil(participants * 0.2));
  const openedPush = new Set(during.filter(({ type }) => type === 'push_open').map(({ uid }) => uid));

  return [
    fire.id, zagreb.format(start).slice(-5), zagreb.format(end).slice(-5), fire.topic,
    participants, counts.length, ratio(counts.length, participants),
    messages.length, ratio(messages.length, counts.length),
    ratio(sum(counts.slice(0, topCount)), messages.length),
    median(firstMessage),
    messages.filter(({ at }) => at < start + FIRST_MINUTES * MINUTE).length,
    ratio(openedPush.size, participants),
  ];
}

// Day 1 is the date of the first fire. A participant is active on a day with at least one event.
function retentionRows(fires, events) {
  const activeOn = (date) => new Set(events.filter(({ at }) => day(at) === date).map(({ uid }) => uid));
  const cohort = fires.length ? activeOn(fires[0].id) : new Set();
  return fires.map(({ id }, index) => {
    const active = activeOn(id).intersection(cohort).size;
    return [index + 1, id, cohort.size, active, ratio(active, cohort.size)];
  });
}

const [fireDocs, userDocs, eventDocs] = await Promise.all(
  ['fires', 'users', 'events'].map((name) => db.collection(name).get()),
);
const fires = fireDocs.docs
  .map((doc) => ({ id: doc.id, ...doc.data() }))
  .filter(({ start }) => start.toMillis() <= Date.now())
  .sort((a, b) => a.start.toMillis() - b.start.toMillis());
const users = userDocs.docs.map((doc) => doc.data().createdAt.toMillis());
const events = eventDocs.docs.map((doc) => ({ ...doc.data(), at: doc.data().at.toMillis() }));

writeCsv('metrike-vatre.csv', [
  'datum', 'pocetak', 'kraj', 'tema', 'sudionika', 'pisalo', 'udio_pisalo',
  'poruka', 'poruka_po_aktivnom', 'udio_poruka_top_20_posto', 'medijan_min_do_prve_poruke',
  'poruka_prvih_15_min', 'udio_push_open',
], fires.map((fire) => fireRow(fire, users, events)));

writeCsv('metrike-zadrzavanje.csv',
  ['dan', 'datum', 'sudionika_1_dan', 'aktivno_od_1_dana', 'udio'],
  retentionRows(fires, events));
