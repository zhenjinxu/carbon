import {
  getLocalTimeZone,
  parseAbsolute,
  parseDate,
  toZoned
} from "@internationalized/date";

const DEFAULT_LOCALE = "en-US";

const DIVISIONS: { amount: number; name: Intl.RelativeTimeFormatUnit }[] = [
  { amount: 60, name: "seconds" },
  { amount: 60, name: "minutes" },
  { amount: 24, name: "hours" },
  { amount: 7, name: "days" },
  { amount: 4.34524, name: "weeks" },
  { amount: 12, name: "months" },
  { amount: Number.POSITIVE_INFINITY, name: "years" }
];

const defaultFormatOptions: Intl.DateTimeFormatOptions = {
  dateStyle: "medium"
};

// `Intl.DateTimeFormat` / `Intl.RelativeTimeFormat` constructors are
// expensive (locale data lookup + ICU init). These caches reuse the
// formatter for repeated call sites — `formatDate(d)` in tables and
// `formatTimeAgo(t)` in feeds run thousands of times per render.
const dateFormatters = new Map<string, Intl.DateTimeFormat>();
function getDateFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const key = `${locale}|${options.timeZone ?? ""}|${options.dateStyle ?? ""}|${
    options.timeStyle ?? ""
  }|${options.year ?? ""}${options.month ?? ""}${options.day ?? ""}`;
  let f = dateFormatters.get(key);
  if (f === undefined) {
    f = new Intl.DateTimeFormat(locale, options);
    dateFormatters.set(key, f);
  }
  return f;
}

const relativeFormatters = new Map<string, Intl.RelativeTimeFormat>();
function getRelativeFormatter(locale: string): Intl.RelativeTimeFormat {
  let f = relativeFormatters.get(locale);
  if (f === undefined) {
    f = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    relativeFormatters.set(locale, f);
  }
  return f;
}

export function convertDateStringToIsoString(dateString: string) {
  return new Date(dateString).toISOString();
}

export function formatDate(
  dateString?: string | null,
  options?: Intl.DateTimeFormatOptions,
  locale?: string,
  timeZone?: string
) {
  if (!dateString) return "";
  const _locale = locale || DEFAULT_LOCALE;
  // The zone must be explicit: the server (container TZ=UTC) and the browser
  // (user TZ) would otherwise render different text and break hydration.
  const zone = options?.timeZone ?? timeZone ?? getLocalTimeZone();
  const formatOptions: Intl.DateTimeFormatOptions = {
    ...(options ?? defaultFormatOptions),
    timeZone: zone
  };
  const formatter = getDateFormatter(_locale, formatOptions);
  try {
    const _dateString = toZoned(parseDate(dateString), zone).toAbsoluteString();

    // @ts-expect-error
    const date = parseAbsolute(_dateString);

    return formatter.format(date.toDate());
  } catch {
    try {
      const date = new Date(dateString);
      return formatter.format(date);
    } catch {
      return dateString;
    }
  }
}

export function formatDateTime(
  isoString: string,
  locale?: string,
  timeZone?: string
) {
  return formatDate(
    isoString,
    { dateStyle: "short", timeStyle: "short" },
    locale,
    timeZone
  );
}

export function formatRelativeTime(isoString: string, locale?: string) {
  if (new Date(isoString).getTime() > new Date().getTime()) {
    return formatTimeFromNow(isoString, locale);
  } else {
    return formatTimeAgo(isoString, locale);
  }
}

export function formatTimeAgo(isoString: string, locale?: string) {
  const relativeFormatter = getRelativeFormatter(locale || DEFAULT_LOCALE);
  let duration = (new Date(isoString).getTime() - Date.now()) / 1000;

  const len = DIVISIONS.length;
  for (let i = 0; i < len; i++) {
    const division = DIVISIONS[i]!;
    if (Math.abs(duration) < division.amount) {
      return relativeFormatter.format(Math.round(duration), division.name);
    }
    duration /= division.amount;
  }
  return "";
}

export function formatTimeFromNow(isoString: string, locale?: string) {
  const relativeFormatter = getRelativeFormatter(locale || DEFAULT_LOCALE);
  let duration = (Date.now() - new Date(isoString).getTime()) / 1000;

  const len = DIVISIONS.length;
  for (let i = 0; i < len; i++) {
    const division = DIVISIONS[i]!;
    if (Math.abs(duration) < division.amount) {
      return relativeFormatter.format(Math.round(-1 * duration), division.name);
    }
    duration /= division.amount;
  }
  return "";
}

export function getDateNYearsAgo(n: number) {
  const date = new Date();
  date.setFullYear(date.getFullYear() - n);
  return date;
}
