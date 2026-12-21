import { router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { logDictionaryCheck } from '../src/db/devCheck';
import { HIDDEN_ROUTES } from '../src/navigation';

/** ⌂ at the top left of each tab's main screen: back to Home. */
function HomeButton() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Home"
      hitSlop={12}
      onPress={() => router.navigate('/')}
      style={styles.home}
    >
      <Text style={styles.homeText}>⌂</Text>
    </Pressable>
  );
}

export default function RootLayout() {
  useEffect(() => {
    if (__DEV__) logDictionaryCheck();
  }, []);

  return (
    <Tabs backBehavior="fullHistory" screenOptions={{ tabBarIconStyle: { display: 'none' }, tabBarLabelStyle: styles.tabLabel }}>
      {/* Home keeps the tab bar but has no tab of its own, so no tab is lit there. */}
      <Tabs.Screen name="index" options={{ href: null, title: 'dizla' }} />
      <Tabs.Screen
        name="activities/index"
        options={{ title: 'Activities', tabBarLabel: 'Activities', headerLeft: () => <HomeButton /> }}
      />
      <Tabs.Screen
        name="topics/index"
        options={{ title: 'Topics', tabBarLabel: 'Topics', headerLeft: () => <HomeButton /> }}
      />
      <Tabs.Screen
        name="library/index"
        options={{ title: 'Library', tabBarLabel: 'Library', headerLeft: () => <HomeButton /> }}
      />
      {HIDDEN_ROUTES.map((name) => (
        <Tabs.Screen key={name} name={name} options={{ href: null }} />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  home: { paddingHorizontal: 16 },
  homeText: { fontSize: 24 },
  tabLabel: { fontSize: 14 },
});
