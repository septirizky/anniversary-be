import { AuditLog } from '../../models/AuditLog.js';
import { EventSettings } from '../../models/EventSettings.js';

export const EVENT_TITLE = 'Bandar Djakarta 25th Anniversary';
const WIB_OFFSET = '+07:00';

// Used until an admin saves the event details for the first time.
export const DEFAULT_EVENT_SETTINGS = Object.freeze({
  eventDate: '2027-01-18',
  startTime: '16:00',
  endTime: '21:00',
  venueName: 'Midaz',
  venueAddress: 'Jl. Jend. Sudirman Kav.52-53, Senayan Kebayoran Baru Jakarta Selatan DKI Jakarta',
  mapsUrl: '',
  dresscodeNote: 'Please Dress Accordingly',
  dresscodeTheme: 'Gatsby',
  dresscode: [
    { label: 'Black', finish: 'SOLID', color: '#050505' },
    { label: 'White', finish: 'SOLID', color: '#fffdf6' },
    { label: 'Gold', finish: 'GOLD', color: '#d3ae58' },
    { label: 'Silver', finish: 'SILVER', color: '#c9ccd8' },
    { label: 'Navy', finish: 'SOLID', color: '#15106a' },
  ],
});

const FIELDS = Object.keys(DEFAULT_EVENT_SETTINGS);
const pick = (source) => Object.fromEntries(FIELDS.map((field) => {
  const value = source[field] ?? DEFAULT_EVENT_SETTINGS[field];
  // Plain objects only (no Mongoose metadata), so the list round-trips cleanly.
  return [field, field === 'dresscode' ? (value?.length ? value : DEFAULT_EVENT_SETTINGS.dresscode).map(({ label, finish, color }) => ({ label, finish, color })) : value];
}));

export function mapsUrlFor(settings) {
  if (settings.mapsUrl) return settings.mapsUrl;
  const query = encodeURIComponent(`${settings.venueName} ${settings.venueAddress}`);
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}

function present(settings, updatedAt = null) {
  const startsAt = new Date(`${settings.eventDate}T${settings.startTime}:00${WIB_OFFSET}`);
  const endsAt = new Date(`${settings.eventDate}T${settings.endTime}:00${WIB_OFFSET}`);
  return {
    ...settings,
    resolvedMapsUrl: mapsUrlFor(settings),
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    timeZone: 'Asia/Jakarta',
    title: EVENT_TITLE,
    updatedAt,
    isDefault: !updatedAt,
  };
}

export async function getEventSettings() {
  const current = await EventSettings.findOne({ scope: 'MAIN' }).lean();
  return current ? present(pick(current), current.updatedAt) : present({ ...DEFAULT_EVENT_SETTINGS });
}

export async function updateEventSettings(input, actor, requestId) {
  const before = await EventSettings.findOne({ scope: 'MAIN' }).lean();
  // Fields left out of the request keep their saved value (e.g. an older dashboard tab
  // that does not send the dresscode yet).
  const provided = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
  const next = pick({ ...(before ? pick(before) : {}), ...provided });
  const updated = await EventSettings.findOneAndUpdate(
    { scope: 'MAIN' },
    { $set: { ...next, updatedBy: actor._id }, $setOnInsert: { scope: 'MAIN' } },
    { new: true, upsert: true, runValidators: true },
  ).lean();
  await AuditLog.create({
    actorUserId: actor._id,
    action: 'EVENT_SETTINGS_UPDATED',
    entityType: 'event_settings',
    entityId: updated._id,
    requestId,
    before: before ? pick(before) : { ...DEFAULT_EVENT_SETTINGS },
    after: next,
  });
  return present(pick(updated), updated.updatedAt);
}

// iCalendar file so guests (notably on iPhone) can add the event to their calendar.
export function buildIcs(settings) {
  const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const escape = (text) => String(text).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bandar Djakarta//Anniversary Invitation//ID',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:bdg-anniversary-${settings.eventDate}@bandardjakarta`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(settings.startsAt)}`,
    `DTEND:${stamp(settings.endsAt)}`,
    `SUMMARY:${escape(settings.title)}`,
    `LOCATION:${escape(`${settings.venueName}, ${settings.venueAddress}`)}`,
    `DESCRIPTION:${escape(`Lokasi: ${settings.resolvedMapsUrl}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
