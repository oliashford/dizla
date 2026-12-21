import { StyleSheet, Text } from 'react-native';

import type { Level, Skill } from '../learn/types';

/** How many dots a level is shown with (levels 0–4). */
const DOTS = 4;

/** Level as plain dots: 2 -> '●●○○'. A level, not a score. */
export function dotsText(level: Level): string {
  return '●'.repeat(level) + '○'.repeat(DOTS - level);
}

/** The word entry's row labels, in display order. */
export const SKILL_ROWS: readonly { skill: Skill; label: string }[] = [
  { skill: 'hear', label: 'Hearing it' },
  { skill: 'say', label: 'Saying it' },
  { skill: 'understand', label: 'Understanding it' },
];

/**
 * The recorded mistake, as the entry shows it. Speak records what it heard ('you said'); Listen
 * records what was typed ('you typed'). Vocab is self-graded and records none; should an
 * understand mistake exist, it is shown neutrally rather than hidden.
 */
export function wrongNote(skill: Skill, lastWrong: string | undefined): string | null {
  if (lastWrong === undefined) return null;
  const verb = skill === 'say' ? 'you said' : skill === 'hear' ? 'you typed' : 'you answered';
  return `${verb} "${lastWrong}"`;
}

export function Dots({ level }: { level: Level }) {
  return (
    <Text style={styles.dots} accessibilityLabel={`level ${level} of ${DOTS}`}>
      {dotsText(level)}
    </Text>
  );
}

const styles = StyleSheet.create({
  dots: { fontSize: 14, color: '#777', letterSpacing: 1 },
});
