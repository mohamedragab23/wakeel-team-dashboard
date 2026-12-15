/** Only an administrator can make or change a supervisor assignment. */
export function canAssignSupervisor(role: unknown): boolean {
  return role === 'admin';
}
