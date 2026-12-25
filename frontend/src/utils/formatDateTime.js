const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short"
});

/**
 * Formats an ISO/Date scan timestamp for display and semantic `<time dateTime>` markup.
 */
export function formatScanDateTime(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return {
    iso: date.toISOString(),
    label: dateTimeFormatter.format(date)
  };
}
