import { setupI18n } from "@lingui/core";
import { compileMessage } from "@lingui/message-utils/compileMessage";
import { I18nProvider as LinguiProvider } from "@lingui/react";
import { type ReactNode, useMemo } from "react";
import { resolveLanguage } from "./config";

type LocaleProviderProps = {
  locale?: string | null;
  catalog?: Record<string, string>;
  children: ReactNode;
};

export function LocaleProvider({
  locale,
  catalog,
  children
}: LocaleProviderProps) {
  const language = resolveLanguage(locale);

  const i18n = useMemo(() => {
    const runtime = setupI18n();
    // `lingui compile` emits string/array catalogs; without a compiler every
    // lookup falls back to "Uncompiled message detected!" and ICU arguments are
    // dropped. Registering the compiler once keeps both behaviours correct.
    runtime.setMessagesCompiler(compileMessage);
    runtime.load(language, catalog ?? {});
    runtime.activate(language);
    return runtime;
  }, [catalog, language]);

  return <LinguiProvider i18n={i18n}>{children}</LinguiProvider>;
}
