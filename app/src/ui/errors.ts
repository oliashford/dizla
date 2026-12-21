import { DB_HELP } from './messages';

/** A learner-database failure as screens show it: what failed, then what to do. */
export function dbErrorText(e: unknown): string {
  return `${e instanceof Error ? e.message : String(e)}. ${DB_HELP}`;
}
