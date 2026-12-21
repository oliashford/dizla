import { lookupLemma, openDictionary } from './dictionary';

/**
 * Dev builds only: logs lookupLemma('comboio') once at startup, to confirm on a device that the
 * bundled dictionary imports and answers (read with `adb logcat -s ReactNativeJS:*`).
 */
export function logDictionaryCheck(): void {
  if (!__DEV__) return;
  openDictionary()
    .then((db) => lookupLemma(db, 'comboio'))
    .then(
      (entry) => console.log(`[dizla] lookupLemma('comboio') = ${JSON.stringify(entry)}`),
      (e: unknown) => console.error(`[dizla] lookupLemma('comboio') failed: ${e instanceof Error ? e.message : String(e)}`),
    );
}
