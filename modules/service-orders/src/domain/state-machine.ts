import { DomainRuleError } from '@aether/validation';

export type ServiceOrderStatus =
  | 'DRAFT'
  | 'REQUESTED'
  | 'IN_ANALYSIS'
  | 'PLANNING'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'AWAITING_RESOURCES'
  | 'RELEASED'
  | 'IN_EXECUTION'
  | 'PAUSED'
  | 'IN_INSPECTION'
  | 'REWORK'
  | 'AWAITING_ACCEPTANCE'
  | 'TECHNICALLY_COMPLETED'
  | 'CLOSED'
  | 'CANCELLED';

/**
 * Official Service Order state machine transitions & required permission per WORKFLOWS.md.
 */
export const ALLOWED_OS_TRANSITIONS: Record<
  ServiceOrderStatus,
  Array<{ to: ServiceOrderStatus; permission: string }>
> = {
  DRAFT: [
    { to: 'REQUESTED', permission: 'os.orders.submit' },
    { to: 'PLANNING', permission: 'os.orders.plan' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  REQUESTED: [
    { to: 'IN_ANALYSIS', permission: 'os.orders.plan' },
    { to: 'PLANNING', permission: 'os.orders.plan' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  IN_ANALYSIS: [
    { to: 'PLANNING', permission: 'os.orders.plan' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  PLANNING: [
    { to: 'PENDING_APPROVAL', permission: 'os.orders.plan' },
    { to: 'APPROVED', permission: 'os.orders.approve' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  PENDING_APPROVAL: [
    { to: 'APPROVED', permission: 'os.orders.approve' },
    { to: 'PLANNING', permission: 'os.orders.approve' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  APPROVED: [
    { to: 'AWAITING_RESOURCES', permission: 'os.orders.release' },
    { to: 'RELEASED', permission: 'os.orders.release' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  AWAITING_RESOURCES: [
    { to: 'RELEASED', permission: 'os.orders.release' },
    { to: 'PLANNING', permission: 'os.orders.plan' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  RELEASED: [
    { to: 'IN_EXECUTION', permission: 'os.orders.start' },
    { to: 'AWAITING_RESOURCES', permission: 'os.orders.release' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  IN_EXECUTION: [
    { to: 'PAUSED', permission: 'os.orders.supervise' },
    { to: 'IN_INSPECTION', permission: 'os.orders.supervise' },
    { to: 'REWORK', permission: 'os.quality.approve' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  PAUSED: [
    { to: 'IN_EXECUTION', permission: 'os.orders.supervise' },
    { to: 'AWAITING_RESOURCES', permission: 'os.orders.supervise' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  IN_INSPECTION: [
    { to: 'REWORK', permission: 'os.quality.approve' },
    { to: 'AWAITING_ACCEPTANCE', permission: 'os.quality.approve' },
    { to: 'TECHNICALLY_COMPLETED', permission: 'os.quality.approve' },
  ],
  REWORK: [
    { to: 'IN_EXECUTION', permission: 'os.orders.supervise' },
    { to: 'IN_INSPECTION', permission: 'os.orders.supervise' },
    { to: 'CANCELLED', permission: 'os.orders.cancel' },
  ],
  AWAITING_ACCEPTANCE: [
    { to: 'TECHNICALLY_COMPLETED', permission: 'os.quality.approve' },
    { to: 'REWORK', permission: 'os.quality.approve' },
  ],
  TECHNICALLY_COMPLETED: [
    { to: 'CLOSED', permission: 'os.orders.close' },
    { to: 'REWORK', permission: 'os.quality.approve' },
  ],
  CLOSED: [
    { to: 'PLANNING', permission: 'os.orders.reopen' },
    { to: 'REWORK', permission: 'os.orders.reopen' },
  ],
  CANCELLED: [],
};

export function resolveTransitionRule(from: ServiceOrderStatus, to: ServiceOrderStatus): { permission: string } {
  const allowed = ALLOWED_OS_TRANSITIONS[from] ?? [];
  const match = allowed.find((t) => t.to === to);
  if (!match) {
    throw new DomainRuleError(
      `Transição de estado da OS não permitida: ${from} → ${to}. Consulte o fluxo operacional homologado.`,
    );
  }
  return { permission: match.permission };
}

/**
 * Checks whether adding directed edge (predecessor -> successor) creates a cycle in the activity DAG (OS-02).
 */
export function hasDirectedPath(
  edges: Array<{ predecessorId: string; successorId: string }>,
  startId: string,
  targetId: string,
): boolean {
  if (startId === targetId) return true;
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.predecessorId) ?? [];
    list.push(e.successorId);
    adj.set(e.predecessorId, list);
  }
  const visited = new Set<string>();
  const stack = [startId];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === targetId) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const nxt of adj.get(curr) ?? []) {
      if (!visited.has(nxt)) stack.push(nxt);
    }
  }
  return false;
}
