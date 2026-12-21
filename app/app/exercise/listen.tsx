import { useNavigation } from 'expo-router';
import { useLayoutEffect } from 'react';

import { NotBuilt } from '../../src/components/NotBuilt';

/**
 * Placeholder (Ruling 3): a later task builds Listen. It will read params `topic` (a topic id or
 * 'mixed') and `resume` ('1' from a Continue card: resume the saved round, src/state/round.ts).
 */
export default function Listen() {
  const navigation = useNavigation();
  useLayoutEffect(() => navigation.setOptions({ title: 'Listen' }), [navigation]);
  return <NotBuilt what="Listen" />;
}
