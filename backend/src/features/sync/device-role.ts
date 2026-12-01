/**
 * The relay and the phone know only ADMIN and EMPLOYEE. An accountant pairs as
 * an employee; the PC still applies the accountant's own role to every action,
 * because the worker signs each action with the user's role from this database.
 */
export function deviceRole(role: string): 'ADMIN' | 'EMPLOYEE' {
  return role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE';
}
