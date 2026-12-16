import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.middleware';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { NotificationsService } from './notifications.service';

const uuid = databaseUuidSchema();
const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  unreadOnly: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
}).strict();
const params = z.object({ notificationId: uuid });
const readMany = z.object({ ids: z.array(uuid).min(1).max(200) }).strict();
const handle = (work: (req: Request<{ notificationId: string }>, res: Response) => Promise<unknown>) =>
  async (req: Request<{ notificationId: string }>, res: Response, next: NextFunction) => {
    try { await work(req, res); } catch (error) { next(error); }
  };

/** The signed-in user's own notifications (the bell). Never another user's. */
export const notificationsRoutes = Router();
notificationsRoutes.get('/', validate(listQuery, 'query'), handle(async (req, res) => {
  const query = req.query as unknown as z.infer<typeof listQuery>;
  res.set('Cache-Control', 'no-store').json({ success: true, data: await NotificationsService.list(req.user!.userId, query) });
}));
notificationsRoutes.get('/unread-count', handle(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ success: true, data: { unread: await NotificationsService.unreadCount(req.user!.userId) } });
}));
notificationsRoutes.post('/read-all', handle(async (req, res) => {
  res.json({ success: true, data: await NotificationsService.markAllRead(req.user!.userId) });
}));
notificationsRoutes.post('/read', validate(readMany), handle(async (req, res) => {
  res.json({ success: true, data: await NotificationsService.markRead(req.user!.userId, req.body.ids) });
}));
notificationsRoutes.post('/:notificationId/read', validate(params, 'params'), handle(async (req, res) => {
  res.json({ success: true, data: await NotificationsService.markOneRead(req.user!.userId, req.params.notificationId) });
}));
