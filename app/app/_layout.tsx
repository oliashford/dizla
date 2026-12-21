import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';

import { logDictionaryCheck } from '../src/db/devCheck';
import { HIDDEN_ROUTES } from '../src/navigation';
import { DetailNav, HomeButton } from '../src/ui/HeaderButtons';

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
        // Detail screens: no tab; Back + ⌂ in the header; each screen sets its own title.
        <Tabs.Screen key={name} name={name} options={{ href: null, title: '', headerLeft: () => <DetailNav /> }} />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabLabel: { fontSize: 14 },
});
