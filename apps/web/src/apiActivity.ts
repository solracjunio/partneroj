import type {
  AuditResponse,
  Feed,
  MarkRead,
  UnreadCount,
  VapidKey,
} from "@partneroj/contracts";
import { call, json } from "./apiClient";

/** What happened (feed, audit) and the phone's notifications. */
export const activityApi = {
  /** "Atividades": the first page, or the one after `before`. */
  feed: (before?: string) =>
    call(
      before === undefined
        ? "/activities"
        : `/activities?before=${encodeURIComponent(before)}`,
      {},
      json<Feed>,
    ),

  /** "Auditoria": the first page, or the one after `before`. */
  audit: (before?: string) =>
    call(
      before === undefined
        ? "/audit"
        : `/audit?before=${encodeURIComponent(before)}`,
      {},
      json<AuditResponse>,
    ),

  /** How many activities are new: the number on the home button. */
  unreadCount: () => call("/activities/unread", {}, json<UnreadCount>),

  /** The activities the screen showed are now read. */
  markRead: (body: MarkRead) =>
    call(
      "/activities/read",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      () => Promise.resolve(undefined),
    ),

  /** The key to subscribe with; 503 when the server sends no pushes. */
  vapidKey: () => call("/notifications/vapid-key", {}, json<VapidKey>),

  /** "Ativar avisos": this phone's subscription, for this session. */
  saveSubscription: (subscription: PushSubscriptionJSON) =>
    call(
      "/notifications/subscription",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription),
      },
      () => Promise.resolve(undefined),
    ),

  /** "Desligar avisos": the server stops sending to this phone. */
  removeSubscription: () =>
    call("/notifications/subscription", { method: "DELETE" }, () =>
      Promise.resolve(undefined),
    ),
};
