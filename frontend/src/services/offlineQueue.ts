import { api } from "../api";

export type OfflineActionKind = "sos" | "safe_broadcast" | "road_report";

export interface QueuedEmergencyAction {
  id: string;
  kind: OfflineActionKind;
  label: string;
  createdAt: string;
  payload: Record<string, any>;
}

const QUEUE_KEY = "geoai_offline_action_queue_v1";

export function loadOfflineQueue(): QueuedEmergencyAction[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: QueuedEmergencyAction[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

export function enqueueOfflineAction(
  kind: OfflineActionKind,
  label: string,
  payload: Record<string, any>
): QueuedEmergencyAction {
  const item: QueuedEmergencyAction = {
    id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    label,
    createdAt: new Date().toISOString(),
    payload,
  };
  const next = [...loadOfflineQueue(), item];
  saveOfflineQueue(next);
  return item;
}

export async function flushOfflineQueue(): Promise<{
  delivered: number;
  remaining: QueuedEmergencyAction[];
}> {
  const items = loadOfflineQueue();
  if (items.length === 0) return { delivered: 0, remaining: [] };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { delivered: 0, remaining: items };
  }

  let delivered = 0;
  const remaining: QueuedEmergencyAction[] = [];

  for (const item of items) {
    try {
      if (item.kind === "sos") {
        await api.sosCreate(item.payload as any);
      } else if (item.kind === "safe_broadcast") {
        await api.safetyBroadcast(item.payload as any);
      } else if (item.kind === "road_report") {
        await api.reportCitizenHazard(item.payload as any);
      }
      delivered += 1;
    } catch {
      remaining.push(item);
    }
  }

  saveOfflineQueue(remaining);
  return { delivered, remaining };
}
