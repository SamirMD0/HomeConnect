/** A one-time code as typed: case, spaces and the dash are ignored. */
export const normalizeCode = (input: string) => input.replace(/[\s-]/g, '').toUpperCase();
