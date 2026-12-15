import { Router } from 'express';
import { z } from 'zod';
import { requireAuthentication } from '../auth/auth.middleware.js';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { AppError } from '../../middleware/errorHandler.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { cancelDraw, completeDraw, createCategory, createPrize, getDraw, listCategories, listDraws, listPrizes, lockWinner, operatorState, prepareDraw, revealWinner, setReady, stageState, updateCategory, updatePrize } from './draw.service.js';

const idSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
const categorySchema = z.object({ name: z.string().trim().min(1).max(100), key: z.string().trim().min(2).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), description: z.string().trim().max(500).default(''), displayOrder: z.number().int().min(0).default(0), isActive: z.boolean().default(true) });
const categoryPatchSchema = categorySchema.partial();
const prizeSchema = z.object({ categoryId: z.string().regex(/^[a-f\d]{24}$/i), name: z.string().trim().min(1).max(120), description: z.string().trim().max(1000).default(''), quantity: z.number().int().min(1).max(500), displayOrder: z.number().int().min(0).default(0), isActive: z.boolean().default(true) });
const prizePatchSchema = prizeSchema.partial();
const prepareSchema = z.object({ prizeId: z.string().regex(/^[a-f\d]{24}$/i), idempotencyKey: z.string().trim().min(8).max(100) });
// The body is optional: "Batalkan" sends no reason.
const cancelSchema = z.preprocess((body) => body ?? {}, z.object({ reason: z.string().trim().max(300).default('Dibatalkan oleh operator') }));
const send = (operation, status = 200) => async (req, res) => {
  const data = await operation(req);
  return res.status(status).json({ success: true, data, requestId: req.id });
};
const drawIdOperation = (operation) => async (req) => {
  if (!req.params.id) throw new AppError(400, 'VALIDATION_ERROR', 'ID undian wajib diisi.');
  return operation(req.params.id, req.user._id, req.id, req.body?.reason);
};

export const adminDrawRouter = Router();
adminDrawRouter.use(requireAuthentication, requirePermission(staffPermissions.STAFF_MANAGE));
adminDrawRouter.get('/categories', send(() => listCategories()));
adminDrawRouter.post('/categories', validateRequest(categorySchema), send((req) => createCategory(req.body, req.user._id, req.id), 201));
adminDrawRouter.patch('/categories/:id', validateRequest(idSchema, 'params'), validateRequest(categoryPatchSchema), send((req) => updateCategory(req.params.id, req.body, req.user._id, req.id)));
adminDrawRouter.get('/prizes', send(() => listPrizes()));
adminDrawRouter.post('/prizes', validateRequest(prizeSchema), send((req) => createPrize(req.body, req.user._id, req.id), 201));
adminDrawRouter.patch('/prizes/:id', validateRequest(idSchema, 'params'), validateRequest(prizePatchSchema), send((req) => updatePrize(req.params.id, req.body, req.user._id, req.id)));
adminDrawRouter.get('/history', send(() => listDraws()));

export const drawOperatorRouter = Router();
drawOperatorRouter.use(requireAuthentication, requirePermission(staffPermissions.DRAW_OPERATE));
drawOperatorRouter.get('/state', send(() => operatorState()));
drawOperatorRouter.get('/:id', validateRequest(idSchema, 'params'), send((req) => getDraw(req.params.id, { stage: true })));
drawOperatorRouter.post('/prepare', validateRequest(prepareSchema), send((req) => prepareDraw(req.body, req.user._id, req.id), 201));
drawOperatorRouter.post('/:id/ready', validateRequest(idSchema, 'params'), send(drawIdOperation(setReady)));
drawOperatorRouter.post('/:id/lock-winner', validateRequest(idSchema, 'params'), send(drawIdOperation(lockWinner)));
drawOperatorRouter.post('/:id/reveal', validateRequest(idSchema, 'params'), send(drawIdOperation(revealWinner)));
drawOperatorRouter.post('/:id/complete', validateRequest(idSchema, 'params'), send(drawIdOperation(completeDraw)));
drawOperatorRouter.post('/:id/cancel', validateRequest(idSchema, 'params'), validateRequest(cancelSchema), send(drawIdOperation(cancelDraw)));

export const drawStageRouter = Router();
drawStageRouter.use(requireAuthentication, requirePermission(staffPermissions.STAGE_OPERATE));
drawStageRouter.get('/state', send(() => stageState()));
