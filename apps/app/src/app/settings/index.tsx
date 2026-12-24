import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { SETTINGS_PAGES } from '@/components/settingsPages';
import { Screen, s, T, TopBar } from '@/components/ui';
import { api } from '@/lib/api';
import { usePanelChat } from '@/lib/panel';
import { c } from '@/lib/theme';

/** Settings: one row per page. */
export default function SettingsIndex() {
  usePanelChat('home');
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  return (
    <Screen
      bar={
        <TopBar
          title="Settings"
          sub={me.data?.person.name}
          onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      }
    >
      <View>
        {SETTINGS_PAGES.filter((p) => !p.show || p.show()).map((p) => (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            onPress={() => router.push(p.id === 'ops' ? '/ops' : `/settings/${p.id}`)}
            style={[s.row, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <T.Body style={{ color: c.ink }}>{p.title}</T.Body>
              <T.Dim style={{ fontSize: 13 }}>{p.about}</T.Dim>
            </View>
            <Ionicons name="chevron-forward" size={18} color={c.ink3} />
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
