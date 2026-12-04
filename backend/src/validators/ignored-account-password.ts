import { z } from 'zod';

/**
 * Signed-in admins are not asked for their password outside Settings. Older
 * phones and desktops may still send one: it is accepted and dropped here, so
 * no service, audit row or fingerprint ever sees it.
 */
export const ignoredAccountPassword = z.unknown().transform((): undefined => undefined).optional();
