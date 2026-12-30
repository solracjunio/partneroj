// Every call of the web app, by subject. Screens import from here.
import { accessApi } from "./apiAccess";
import { activityApi } from "./apiActivity";
import { ballotsApi } from "./apiBallots";
import { choicesApi } from "./apiChoices";
import { entriesApi } from "./apiEntries";
import { reportsApi } from "./apiReports";
import { settlementApi } from "./apiSettlement";

export type {
  InvitePreview,
  Me,
  MemberAccess,
  NewInvite,
  RevokedAccess,
} from "./apiAccess";
export type { ChoiceKind } from "./apiChoices";
export type { Failure, Result } from "./apiClient";
export type { AddedReceipt, MovementSubmission } from "./apiEntries";

export const api = {
  ...accessApi,
  ...activityApi,
  ...ballotsApi,
  ...choicesApi,
  ...entriesApi,
  ...reportsApi,
  ...settlementApi,
};
