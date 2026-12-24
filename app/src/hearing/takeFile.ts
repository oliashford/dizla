import { File, Paths } from 'expo-file-system';

/**
 * The one Speak take in flight, in the app cache. A fixed name: only one take runs at a time, and
 * a take left behind by a crash or kill is deleted at app start (app/_layout) and again when Speak
 * opens. Voice recordings never persist.
 */
export const takeFile = () => new File(Paths.cache, 'speak-take.wav');

/** Deletes the take if it is there. Throws if it can't, naming why. */
export function deleteTake(): void {
  const f = takeFile();
  if (!f.exists) return;
  try {
    f.delete();
  } catch (e) {
    throw new Error(`Couldn't delete your recording: ${e instanceof Error ? e.message : String(e)}`);
  }
}
