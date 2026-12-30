import React from 'react';
import { Badge, type BadgeTone } from '../../../components/ui/Badge';
import { ServiceJobStatus } from '../types/service.types';
import { STATUS_LABELS } from '../utils/service-labels';
import { serviceStatusTone } from '../utils/service-status';

const TONES: Record<ReturnType<typeof serviceStatusTone>, BadgeTone> = { green: 'success', red: 'danger', amber: 'warning', blue: 'info', gray: 'neutral' };

export const ServiceJobStatusChip: React.FC<{ status: ServiceJobStatus }> = ({ status }) => (
  <Badge tone={TONES[serviceStatusTone(status)]}>{STATUS_LABELS[status] ?? 'Unknown status'}</Badge>
);
