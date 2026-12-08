/** Runtime rollback control for price-alert search attribution. */
export function priceAlertOptionalActivityEnabled() {
  const mode = process.env.PRICE_ALERT_OPTIONAL_ACTIVITY_MODE;
  return mode === undefined || mode === "record";
}
