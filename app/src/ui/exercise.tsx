import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { resolveTopicId, TOPICS } from '../content/packs';
import { topicLabel } from '../learn/activities';
import type { Item } from '../learn/types';
import type { Round } from '../state/round';
import { NoVoice } from './NoVoice';

/**
 * What the exercise screens (Vocab, Listen) share: their look, the screens around the cards
 * (messages, the end) and the card heading. The round logic is in useRound.
 */

/** A way out of, or on from, a screen with nothing to play. */
export type Action = { label: string; onPress: () => void };

/** A screen with nothing to play: why, a hint, and where to go. `noVoice` adds the No pt-PT voice panel. */
export type Message = {
  kind: 'message';
  key: string;
  text: string;
  hint?: string;
  actions: Action[];
  error?: boolean;
  noVoice?: boolean;
};

export const toActivities: Action = { label: 'Back to Activities', onPress: () => router.navigate('/activities') };

/**
 * Nothing in the pool is due or new in the activity's skills: says why and where to go.
 * `metAny`: whether Mine has any pack item (Mixed only).
 */
export function nothingToPractise(key: string, topicId: string, metAny: boolean): Message {
  if (topicId !== 'mixed') {
    return {
      kind: 'message',
      key,
      text: `Nothing to practise in ${topicLabel(resolveTopicId(topicId), TOPICS)} right now: you have met every word here, and none is due for review yet.`,
      hint: 'Try Mixed or another topic in Activities.',
      actions: [toActivities],
    };
  }
  return metAny
    ? {
        kind: 'message',
        key,
        text: 'Nothing to practise in Mixed right now: none of the words you have met is due for review yet.',
        hint: 'Pick a topic in Activities to meet new words.',
        actions: [toActivities],
      }
    : {
        kind: 'message',
        key,
        text: 'Nothing to practise in Mixed yet: it draws on words you have met, and you have met none so far.',
        hint: 'Start with a topic in Activities.',
        actions: [toActivities],
      };
}

/** A sentence activity opened on a topic where no item has a sentence to carry a card. */
export function noSentences(key: string): Message {
  return {
    kind: 'message',
    key,
    text: 'No sentences for this topic yet',
    hint: 'Try Mixed or another topic in Activities.',
    actions: [toActivities],
  };
}

/**
 * A one-card round asked for an item that is never practised on its own: a frame (`practisable`),
 * whose blank text-to-speech would read out.
 */
export function notPractisable(key: string, item: Item, actions: Action[]): Message {
  return { kind: 'message', key, text: `"${item.pt}" is a frame to fill in: it is practised in sentences, not on its own.`, actions, error: true };
}

/** A topic round that isn't a known topic, an old topic id (resolveTopicId) or 'mixed' (null when it is fine). */
export function badTopic(key: string, topicId: string | undefined): Message | null {
  if (topicId === undefined || topicId === '') return { kind: 'message', key, text: 'No topic was given for this round.', actions: [toActivities], error: true };
  if (topicId !== 'mixed' && !TOPICS.some((t) => t.id === resolveTopicId(topicId))) {
    return { kind: 'message', key, text: `No topic "${topicId}" in this version of dizla.`, actions: [toActivities], error: true };
  }
  return null;
}

export function ActionButtons({ actions }: { actions: Action[] }) {
  return (
    <>
      {actions.map((a) => (
        <Pressable key={a.label} accessibilityRole="button" onPress={a.onPress} style={({ pressed }) => [exerciseStyles.act, pressed && exerciseStyles.pressed]}>
          <Text style={exerciseStyles.actText}>{a.label}</Text>
        </Pressable>
      ))}
    </>
  );
}

export function MessageScreen({ message }: { message: Message }) {
  return (
    <ScrollView style={exerciseStyles.screen} contentContainerStyle={exerciseStyles.content}>
      {message.noVoice && <NoVoice detail={message.text} />}
      {!message.noVoice && (
        <Text style={message.error ? exerciseStyles.error : exerciseStyles.message} accessibilityLiveRegion={message.error ? 'polite' : undefined}>
          {message.text}
        </Text>
      )}
      {message.hint !== undefined && <Text style={exerciseStyles.hint}>{message.hint}</Text>}
      <ActionButtons actions={message.actions} />
    </ScrollView>
  );
}

/**
 * The end of a round: "Done: K of N <verb>", where the dots are, and ways back: `first` (e.g.
 * Back to the word) or else the round's topic, then Activities. Nothing like a score is stored.
 * `extra`: a part added after " · " (Listen: "2 with the word shown"), when given.
 */
export function DoneScreen({
  round,
  known,
  answered,
  verb,
  first,
  extra,
}: {
  round: Round;
  known: number;
  answered: number;
  verb: string;
  first?: Action;
  extra?: string;
}) {
  const actions: Action[] = [];
  if (first !== undefined) actions.push(first);
  else {
    const topic = TOPICS.find((t) => t.id === resolveTopicId(round.topicId));
    if (topic !== undefined) {
      actions.push({ label: `Back to ${topic.name}`, onPress: () => router.navigate({ pathname: '/topics/[id]', params: { id: topic.id } }) });
    }
  }
  actions.push(toActivities);
  return (
    <ScrollView style={exerciseStyles.screen} contentContainerStyle={exerciseStyles.content}>
      <Text style={exerciseStyles.done} accessibilityRole="header">{`Done: ${known} of ${answered} ${verb}${extra !== undefined ? ` · ${extra}` : ''}`}</Text>
      <Text style={exerciseStyles.hint}>Each word&apos;s dots in the Library show where it stands now.</Text>
      <ActionButtons actions={actions} />
    </ScrollView>
  );
}

/** loadRound and deal only hand over known cards: reaching this is a bug, said out loud. */
export function UnknownCard({ id }: { id: string }) {
  return (
    <View style={[exerciseStyles.screen, exerciseStyles.content]}>
      <Text style={exerciseStyles.error}>{`Card "${id}" is not in this version of dizla.`}</Text>
    </View>
  );
}

/**
 * "<topic> · card n of m", counting only the cards this version can play (`isKnown`), and the
 * note about skipped cards a resumed round may carry.
 */
export function CardHeading({ round, id, isKnown, note }: { round: Round; id: string; isKnown: (id: string) => boolean; note: string | null }) {
  const playable = round.itemIds.filter(isKnown);
  return (
    <>
      <Text style={exerciseStyles.tag} accessibilityRole="header">
        {`${topicLabel(resolveTopicId(round.topicId), TOPICS)} · card ${playable.indexOf(id) + 1} of ${playable.length}`}
      </Text>
      {note !== null && <Text style={exerciseStyles.error}>{note}</Text>}
    </>
  );
}

/** A failed save or markMet, shown with the card still there. */
export function Problem({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <Text style={exerciseStyles.error} accessibilityLiveRegion="polite">
      {text}
    </Text>
  );
}

export const exerciseStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 16 },
  tag: { color: '#777', fontSize: 13 },
  card: { marginTop: 14 },
  big: { fontSize: 30, fontWeight: '700', color: '#111', marginTop: 4 },
  answer: { fontSize: 22, color: '#111', marginTop: 16 },
  hint: { color: '#777', fontSize: 14, marginTop: 14 },
  message: { fontSize: 16, color: '#333', lineHeight: 22 },
  done: { fontSize: 22, fontWeight: '600', color: '#111' },
  row: { flexDirection: 'row' },
  grow: { flex: 1 },
  gap: { marginLeft: 10 },
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginTop: 18, alignItems: 'center' },
  pressed: { backgroundColor: '#f3faf6' },
  disabled: { opacity: 0.4 },
  actText: { fontSize: 16, color: '#111' },
  error: { color: '#b00020', fontSize: 14, marginTop: 10 },
});
