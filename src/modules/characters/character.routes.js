import { Router } from 'express';
import { listCharacters } from '../invitations/invitation.controller.js';
export const characterPublicRouter = Router();
characterPublicRouter.get('/', listCharacters);
