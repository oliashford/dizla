import { useNavigation } from 'expo-router';
import { useLayoutEffect } from 'react';

import { NotBuilt } from '../../src/components/NotBuilt';

/**
 * Placeholder (Ruling 3): Task 8 builds Vocab. It will read params `topic` (a topic id or 'mixed')
 * with `resume` ('1' from a Continue card: resume the saved round, src/state/round.ts), or `item`
 * for a 1-item round (the word entry's "Practise this word"). Until then it only says it isn't built.
 */
export default function Vocab() {
  const navigation = useNavigation();
  useLayoutEffect(() => navigation.setOptions({ title: 'Vocab' }), [navigation]);
  return <NotBuilt what="Vocab" />;
}
