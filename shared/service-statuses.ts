/** What every screen and report calls a repair's status: the shop PC, the phone and the server read this one list. */
export const SERVICE_STATUS_LABELS = {
  RECEIVED: 'Received',
  INSPECTION_PENDING: 'Awaiting inspection',
  IN_WORKSHOP_REPAIR: 'Repairing in our workshop',
  SENT_TO_COMPANY: 'Sent to the company',
  COMPANY_HOME_MAINTENANCE: 'Company home visit',
  WAITING_FOR_PART: 'Waiting for part',
  WAITING_CUSTOMER_APPROVAL: 'Waiting for customer approval',
  RETURNED_TO_COMPANY: 'Returned to the company',
  READY_FOR_PICKUP: 'Ready for pickup',
  DELIVERED_TO_CUSTOMER: 'Returned to customer',
  PRODUCT_EXCHANGE: 'Replaced with new unit',
  CANCELLED: 'Cancelled',
  NOT_REPAIRABLE: 'Not repairable',
} as const;
