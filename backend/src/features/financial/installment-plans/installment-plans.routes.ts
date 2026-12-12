import { Router } from 'express';
import { validate } from '../../../middleware/validate.middleware';
import { requireFinancialAdmin, requireFinancialPaymentRecorder } from '../authorization/financial-policy';
import { InstallmentPlansController } from './installment-plans.controller';
import {
  cancelInstallmentPlanSchema,
  createInstallmentPlanPaymentSchema,
  createInstallmentPlanSchema,
  customerInstallmentPlanParamsSchema,
  installmentPlanParamsSchema,
  listCustomerInstallmentPlansQuerySchema,
  updateInstallmentPlanSchema,
} from './installment-plans.validator';

export const customerInstallmentPlansRoutes = Router();
export const installmentPlansRoutes = Router();

customerInstallmentPlansRoutes.get(
  '/:customerId/installment-plans',
  validate(customerInstallmentPlanParamsSchema, 'params'),
  validate(listCustomerInstallmentPlansQuerySchema, 'query'),
  InstallmentPlansController.listCustomerPlans
);

customerInstallmentPlansRoutes.post(
  '/:customerId/installment-plans',
  validate(customerInstallmentPlanParamsSchema, 'params'),
  requireFinancialAdmin,
  validate(createInstallmentPlanSchema),
  InstallmentPlansController.createPlan
);

installmentPlansRoutes.get(
  '/:planId',
  validate(installmentPlanParamsSchema, 'params'),
  InstallmentPlansController.getPlan
);

installmentPlansRoutes.get(
  '/:planId/payments',
  validate(installmentPlanParamsSchema, 'params'),
  InstallmentPlansController.listPlanPayments
);

installmentPlansRoutes.patch(
  '/:planId',
  validate(installmentPlanParamsSchema, 'params'),
  requireFinancialAdmin,
  validate(updateInstallmentPlanSchema),
  InstallmentPlansController.updatePlan
);

installmentPlansRoutes.post(
  '/:planId/corrections',
  validate(installmentPlanParamsSchema, 'params'),
  requireFinancialAdmin,
  validate(updateInstallmentPlanSchema),
  InstallmentPlansController.correctPlan
);

installmentPlansRoutes.post(
  '/:planId/payments',
  validate(installmentPlanParamsSchema, 'params'),
  requireFinancialPaymentRecorder,
  validate(createInstallmentPlanPaymentSchema),
  InstallmentPlansController.recordPlanPayment
);

installmentPlansRoutes.post(
  '/:planId/cancel',
  validate(installmentPlanParamsSchema, 'params'),
  requireFinancialAdmin,
  validate(cancelInstallmentPlanSchema),
  InstallmentPlansController.cancelPlan
);
