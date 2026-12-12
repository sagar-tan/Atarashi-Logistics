/**
 * Signed-in, approved driver: four tabs. JS tabs (no extra native module), so this ships over the air.
 * Home stays mounted while other tabs are open, so GPS reporting and job polling keep running.
 */
import { Tabs } from 'expo-router/js-tabs';
import { History, House, UserRound, Wallet } from 'lucide-react-native';
import React from 'react';

import { theme } from '@/theme/theme';

const { colors } = theme;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.textPrimary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarHideOnKeyboard: true,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
        },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Home', tabBarIcon: ({ color, size }) => <House color={color} size={size - 2} /> }}
      />
      <Tabs.Screen
        name="trips"
        options={{ title: 'Trips', tabBarIcon: ({ color, size }) => <History color={color} size={size - 2} /> }}
      />
      <Tabs.Screen
        name="earnings"
        options={{ title: 'Earnings', tabBarIcon: ({ color, size }) => <Wallet color={color} size={size - 2} /> }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: 'Account', tabBarIcon: ({ color, size }) => <UserRound color={color} size={size - 2} /> }}
      />
    </Tabs>
  );
}
