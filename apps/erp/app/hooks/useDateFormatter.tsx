import {
  formatDate,
  formatDateTime,
  formatRelativeTime,
  formatTimeAgo
} from "@carbon/utils";
import { useLocale } from "@react-aria/i18n";
import { useCallback } from "react";
import { useTimezone } from "./useTimezone";

export function useDateFormatter() {
  const { locale } = useLocale();
  // The location timezone keeps server and client output identical; without it
  // the container (UTC) and the browser (user zone) disagree and React reports
  // a hydration error. Relative time stays zone-free.
  const timeZone = useTimezone();

  return {
    formatDate: useCallback(
      (dateString?: string | null, options?: Intl.DateTimeFormatOptions) =>
        formatDate(dateString, options, locale, timeZone),
      [locale, timeZone]
    ),
    formatDateTime: useCallback(
      (isoString: string) => formatDateTime(isoString, locale, timeZone),
      [locale, timeZone]
    ),
    formatRelativeTime: useCallback(
      (isoString: string) => formatRelativeTime(isoString, locale),
      [locale]
    ),
    formatTimeAgo: useCallback(
      (isoString: string) => formatTimeAgo(isoString, locale),
      [locale]
    )
  };
}
