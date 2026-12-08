const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const HOTEL_EARLIEST_TIMEZONE_OFFSET_HOURS = -12;

export function parseIsoDateValue(value: string) {
  if (!isoDatePattern.test(value)) return null;

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}

export function earliestCurrentHotelCalendarDate(now = new Date()) {
  return new Date(
    now.getTime() + HOTEL_EARLIEST_TIMEZONE_OFFSET_HOURS * 60 * 60 * 1000,
  ).toISOString().slice(0, 10);
}

export function isHotelTodayOrFutureDate(value: string, now = new Date()) {
  return Boolean(
    parseIsoDateValue(value)
      && value >= earliestCurrentHotelCalendarDate(now),
  );
}
