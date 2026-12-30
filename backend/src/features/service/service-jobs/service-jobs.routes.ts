import { raw, Router, type Request } from 'express';
import { z } from 'zod';
import { AuthenticationError, ValidationError } from '../../../lib/errors';
import { validate } from '../../../middleware/validate.middleware';
import { RECEIPT_LIMITS } from '../../suppliers/receipts/receipts.service';
import { getServiceJobPhoto, listServiceJobPhotos, photoClientKey, serviceJobPhotoStage, storeServiceJobPhoto } from './service-job-photos';
import { requireServiceAdmin } from '../authorization/service-policy';
import { ServiceJobsController } from './service-jobs.controller';
import {
  cancelServiceJobSchema, changeServiceStatusSchema, createServiceJobSchema,
  customerServiceJobsParamsSchema, jobSuppliersQuerySchema, reopenServiceJobSchema, serviceAuditQuerySchema,
  serviceJobListQuerySchema, serviceJobParamsSchema, updateServiceJobSchema,
} from './service-jobs.validator';

export const serviceJobsRoutes = Router();
export const customerServiceJobsRoutes = Router();

serviceJobsRoutes.get('/summary', ServiceJobsController.summary);
serviceJobsRoutes.get('/repairers', ServiceJobsController.repairers);
serviceJobsRoutes.get('/', validate(serviceJobListQuerySchema, 'query'), ServiceJobsController.list);
serviceJobsRoutes.post('/', validate(createServiceJobSchema), ServiceJobsController.create);
serviceJobsRoutes.get('/:serviceJobId/audit', requireServiceAdmin, validate(serviceJobParamsSchema, 'params'), validate(serviceAuditQuerySchema, 'query'), ServiceJobsController.audit);
serviceJobsRoutes.get('/:serviceJobId/suppliers', validate(serviceJobParamsSchema, 'params'), validate(jobSuppliersQuerySchema, 'query'), ServiceJobsController.suppliers);
serviceJobsRoutes.post('/:serviceJobId/status', validate(serviceJobParamsSchema, 'params'), validate(changeServiceStatusSchema), ServiceJobsController.status);
serviceJobsRoutes.post('/:serviceJobId/cancel', requireServiceAdmin, validate(serviceJobParamsSchema, 'params'), validate(cancelServiceJobSchema), ServiceJobsController.cancel);
serviceJobsRoutes.post('/:serviceJobId/reopen', requireServiceAdmin, validate(serviceJobParamsSchema, 'params'), validate(reopenServiceJobSchema), ServiceJobsController.reopen);
// Photos (M3): several per job, tagged intake or delivery. X-Photo-Key makes a repeat safe.
const photoParams = z.object({ serviceJobId: serviceJobParamsSchema.shape.serviceJobId, photoId: serviceJobParamsSchema.shape.serviceJobId.optional() });
const photoStage = (req: Request) => serviceJobPhotoStage(z.object({ stage: z.enum(['intake', 'delivery']) }).strict().parse(req.query).stage);
serviceJobsRoutes.post('/:serviceJobId/photos', raw({ type: RECEIPT_LIMITS.allowedMimes, limit: '8mb' }), async (req, res, next) => {
  try {
    if (!req.user || !req.branchScope) throw new AuthenticationError();
    const { serviceJobId } = photoParams.parse(req.params);
    const stage = photoStage(req);
    if (!Buffer.isBuffer(req.body)) throw new ValidationError('Send the photo as image bytes');
    const result = await storeServiceJobPhoto({ serviceJobId, userId: req.user.userId, stage, clientKey: photoClientKey(req.header('X-Photo-Key')),
      mime: req.headers['content-type']?.split(';')[0] ?? '', bytes: req.body }, req.branchScope);
    res.status(result.repeated ? 200 : 201).json({ success: true, data: { ...result.photo, repeated: result.repeated } });
  } catch (error) { next(error instanceof z.ZodError ? new ValidationError('Choose the photo stage: intake or delivery') : error); }
});
serviceJobsRoutes.get('/:serviceJobId/photos', async (req, res, next) => {
  try {
    if (!req.user || !req.branchScope) throw new AuthenticationError();
    res.json({ success: true, data: await listServiceJobPhotos(photoParams.parse(req.params).serviceJobId, req.branchScope) });
  } catch (error) { next(error instanceof z.ZodError ? new ValidationError('Invalid service job') : error); }
});
serviceJobsRoutes.get('/:serviceJobId/photos/:photoId', async (req, res, next) => {
  try {
    if (!req.user || !req.branchScope) throw new AuthenticationError();
    const params = photoParams.required().parse(req.params);
    const result = await getServiceJobPhoto(params.serviceJobId, params.photoId, req.branchScope);
    res.setHeader('Content-Type', result.photo.mime); res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.send(result.bytes);
  } catch (error) { next(error instanceof z.ZodError ? new ValidationError('Invalid service job photo') : error); }
});
serviceJobsRoutes.patch('/:serviceJobId', validate(serviceJobParamsSchema, 'params'), validate(updateServiceJobSchema), ServiceJobsController.update);
serviceJobsRoutes.get('/:serviceJobId', validate(serviceJobParamsSchema, 'params'), ServiceJobsController.get);

customerServiceJobsRoutes.get('/:customerId/service-jobs', validate(customerServiceJobsParamsSchema, 'params'), validate(serviceJobListQuerySchema, 'query'), ServiceJobsController.listCustomer);
