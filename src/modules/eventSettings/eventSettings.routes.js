import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.middleware.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { buildIcs, getEventSettings, updateEventSettings } from './eventSettings.service.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam harus HH:MM');
export const updateEventSettingsSchema = z.object({
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD')
    .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), 'Tanggal tidak valid'),
  startTime: time,
  endTime: time,
  venueName: z.string().trim().min(2, 'Nama tempat wajib diisi').max(80),
  venueAddress: z.string().trim().min(5, 'Alamat wajib diisi').max(300),
  dresscodeNote: z.string().trim().max(80).optional(),
  dresscodeTheme: z.string().trim().max(60).optional(),
  dresscode: z.array(z.object({
    label: z.string().trim().min(1, 'Nama warna wajib diisi').max(30),
    finish: z.enum(['SOLID', 'GOLD', 'SILVER']).default('SOLID'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Kode warna harus seperti #1A2B3C').default('#000000'),
  })).min(1, 'Minimal satu warna dresscode').max(8, 'Maksimal 8 warna dresscode').optional(),
  mapsUrl: z.union([z.literal(''), z.string().trim().max(500).url('Link Google Maps tidak valid').refine((value) => value.startsWith('https://'), 'Link harus diawali https://')]).default(''),
}).refine((value) => value.endTime > value.startTime, { path: ['endTime'], message: 'Jam selesai harus setelah jam mulai' });

export const adminEventSettingsRouter = Router();
adminEventSettingsRouter.use(requireRoles('ADMIN'));
adminEventSettingsRouter.get('/', async (req, res, next) => {
  try { return res.json({ success: true, data: await getEventSettings(), requestId: req.id }); }
  catch (error) { return next(error); }
});
adminEventSettingsRouter.put('/', validateRequest(updateEventSettingsSchema), async (req, res, next) => {
  try { return res.json({ success: true, data: await updateEventSettings(req.body, req.user, req.id), requestId: req.id }); }
  catch (error) { return next(error); }
});

export const publicEventSettingsRouter = Router();
publicEventSettingsRouter.get('/', async (req, res, next) => {
  try { return res.json({ success: true, data: await getEventSettings(), requestId: req.id }); }
  catch (error) { return next(error); }
});
publicEventSettingsRouter.get('/calendar.ics', async (req, res, next) => {
  try {
    const ics = buildIcs(await getEventSettings());
    res.set('Content-Type', 'text/calendar; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="bandar-djakarta-25th-anniversary.ics"');
    return res.send(ics);
  } catch (error) { return next(error); }
});
