export const customerAccountActivityHeader = "x-kt-account-activity-id";

/** These names describe successful application writes and contain no settings values. */
export const customerAccountActionLabels = {
  profile_details_saved: "Personal details saved",
  travel_preferences_saved: "Travel preferences saved",
  display_preferences_saved: "Display preferences saved",
  email_preferences_saved: "Email preferences saved",
  security_alert_preferences_saved: "Security alert preferences saved",
  notification_marked_read: "Notification marked as read",
  notifications_marked_read: "Notifications marked as read",
  notification_removed: "Notification removed",
} as const;

export type CustomerAccountAction = keyof typeof customerAccountActionLabels;

export function isCustomerAccountAction(value: string): value is CustomerAccountAction {
  return Object.hasOwn(customerAccountActionLabels, value);
}
