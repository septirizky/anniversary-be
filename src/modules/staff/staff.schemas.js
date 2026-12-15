import { z } from 'zod';
import { STAFF_ROLES } from '../../models/StaffUser.js';

export const createStaffSchema = z.object({
  username: z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/).transform((value) => value.toLowerCase()),
  displayName: z.string().trim().min(1).max(100),
  password: z.string().min(12).max(200),
  role: z.enum(STAFF_ROLES),
}).strict();

export const updateStaffSchema = z.object({
  role: z.enum(STAFF_ROLES).optional(),
  isActive: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one field must be provided');

export const staffIdSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
