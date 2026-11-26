// Re-export the inngest client and helpers
export { inngest } from "./client.ts";

import {
  auditFunction,
  embeddingFunction,
  eventQueueFunction,
  searchFunction,
  syncFunction,
  webhookFunction,
  workflowFunction
} from "./functions/events";
import {
  accountingBackfillFunction,
  jiraSyncFunction,
  linearSyncFunction,
  paperlessPartsFunction,
  slackDocumentAssignmentUpdateFunction,
  slackDocumentCreatedFunction,
  slackDocumentStatusUpdateFunction,
  slackDocumentTaskUpdateFunction,
  syncExternalAccountingFunction,
  timeCardAutoCloseFunction,
  u8WorkOrderImportFunction
} from "./functions/integrations";
import { extractPartDrawingFunction } from "./functions/items/extract-part-drawing";
// Import all functions
import {
  notifyFunction,
  sendEmailFunction,
  sendSlackFunction
} from "./functions/notifications";
import {
  auditArchiveFunction,
  cleanupFunction,
  dispatchFunction,
  jobArchiveFunction,
  mrpFunction,
  notificationDigestFunction,
  notificationPurgeFunction,
  u8WorkOrderImportSchedulerFunction,
  updateExchangeRatesFunction,
  weeklyFunction
} from "./functions/scheduled";
import {
  modelThumbnailFunction,
  onboardFunction,
  postTransactionFunction,
  printJobDeliverFunction,
  printJobFunction,
  recalculateFunction,
  rescheduleJobFunction,
  updatePermissionsFunction,
  userAdminFunction
} from "./functions/tasks";

// Export all functions for serving via serve() or connect()
export const functions = [
  // Notifications
  notifyFunction,
  sendEmailFunction,
  sendSlackFunction,
  // Event handlers
  auditFunction,
  eventQueueFunction,
  searchFunction,
  syncFunction,
  webhookFunction,
  workflowFunction,
  embeddingFunction,
  // Items
  extractPartDrawingFunction,
  // Tasks
  modelThumbnailFunction,
  updatePermissionsFunction,
  recalculateFunction,
  userAdminFunction,
  postTransactionFunction,
  rescheduleJobFunction,
  onboardFunction,
  printJobFunction,
  printJobDeliverFunction,
  // Scheduled
  cleanupFunction,
  dispatchFunction,
  auditArchiveFunction,
  jobArchiveFunction,
  mrpFunction,
  weeklyFunction,
  updateExchangeRatesFunction,
  notificationDigestFunction,
  notificationPurgeFunction,
  u8WorkOrderImportSchedulerFunction,
  // Integrations
  jiraSyncFunction,
  linearSyncFunction,
  paperlessPartsFunction,
  accountingBackfillFunction,
  syncExternalAccountingFunction,
  slackDocumentCreatedFunction,
  slackDocumentStatusUpdateFunction,
  slackDocumentTaskUpdateFunction,
  slackDocumentAssignmentUpdateFunction,
  timeCardAutoCloseFunction,
  u8WorkOrderImportFunction
];
