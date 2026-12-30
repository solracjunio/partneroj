import type { ProjectSettlement } from "@partneroj/contracts";
import { call, json } from "./apiClient";

const path = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}/settlement`;

/** "Acerto": the state for every member, the announcement for admins. */
export const settlementApi = {
  settlement: (projectId: string) =>
    call(path(projectId), {}, json<ProjectSettlement>),

  /** There is no way back: it freezes the project's entries. */
  announceSettlement: (projectId: string) =>
    call(`${path(projectId)}/announce`, { method: "POST" }, () =>
      Promise.resolve(null),
    ),
};
