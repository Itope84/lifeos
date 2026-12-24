import { Ionicons } from '@expo/vector-icons';
import { router, usePathname } from 'expo-router';
import { type ReactNode, useEffect } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLive } from '@/lib/live';
import { backPanel, goPanel, usePanel, viewChats, WIDE } from '@/lib/panel';
import { useReading } from '@/lib/reading';
import { c, f, shape } from '@/lib/theme';
import { AgentPanel } from './AgentPanel';
import { ApprovalTray } from './Approvals';
import { FilesGallery } from './FilesGallery';
import { NoteView } from './NoteView';
import { PassageBar } from './Passage';
import { ReadingBar } from './Reading';
import { Search } from './Search';
import { T } from './ui';
import { ViewChats } from './views/ViewChats';

/**
 * The frame: the page with the bottom nav, and the agent docked beside it on a wide screen or behind a round
 * button on a phone.
 */
export function Shell({ children }: { children: ReactNode }) {
  const { width } = useWindowDimensions();
  const { chat, open, collapsed, search } = usePanel();
  const path = usePathname();
  const reading = useReading((s) => !!s.source);
  const wide = width >= WIDE;
  const docked = wide && !collapsed && chat !== null;
  // A view fills the screen, under the status bar too, and brings its own way back.
  const full = path.startsWith('/view/');
  // Its chat was asked for from its own bar: closing it puts it away.
  const shut = full ? { chat: null, open: false } : { collapsed: true };
  const viewId = full ? (path.split('/')[2] ?? '') : '';
  const panel = (onClose: () => void) => {
    if (!full) return <AgentPanel onClose={onClose} />;
    // Beside a view: its list, or a chat, a note or a chat's files opened from there.
    if (chat === viewChats(viewId)) return <ViewChats id={viewId} onClose={onClose} />;
    const onBack = () => backPanel(viewId);
    const right = (
      <Pressable role="button" aria-label="Close" onPress={onClose} hitSlop={8}>
        <Ionicons name="close" size={22} color={c.ink3} />
      </Pressable>
    );
    const [, kind, of = ''] = /^(note|files):(.+)$/.exec(chat ?? '') ?? [];
    if (kind === 'files') return <FilesGallery chat={of} onBack={onBack} right={right} />;
    if (kind === 'note') {
      const [scope = '', slug = ''] = of.split('/');
      return (
        <NoteView
          key={of}
          scope={scope}
          slug={slug}
          onBack={onBack}
          onOpen={(id) => goPanel(`note:${id}`)}
          right={right}
          beside
        />
      );
    }
    return <AgentPanel onClose={onClose} onBack={onBack} />;
  };
  // Close the agent overlay when you move to another page.
  useEffect(() => usePanel.setState({ open: false }), [path]);
  // ⌘K / Ctrl+K opens search.
  useEffect(() => {
    // Web only: in the Android app `window` exists but has no addEventListener.
    if (Platform.OS !== 'web') return;
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        usePanel.setState({ search: 'all' });
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <SafeAreaView
      edges={full ? [] : ['top', 'bottom']}
      style={{ flex: 1, backgroundColor: c.canvas }}
    >
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={{ flex: 1 }}>
          <View style={{ flex: 1 }}>{children}</View>
          {/* In the panel instead while that's open over the page. */}
          {!wide && open && chat !== null ? null : <ReadingBar />}
          {full ? null : <BottomNav />}
        </View>
        {docked ? (
          <View style={[st.dock, { width: Math.min(440, width * 0.3) }]}>
            {panel(() => usePanel.setState(shut))}
          </View>
        ) : null}
      </View>
      {/* Home, and pages that have a chat (a chat's page or lesson, a note); not lists or Settings. */}
      {chat !== null &&
      !docked &&
      (path === '/' || path.startsWith('/chat/') || path.startsWith('/note/')) ? (
        <View style={[st.fabs, reading && { bottom: 86 + 58 }]} pointerEvents="box-none">
          <Fab
            icon="chatbubble-ellipses-outline"
            onPress={() => usePanel.setState(wide ? { collapsed: false } : { open: true })}
          />
        </View>
      ) : null}
      {!wide && chat !== null ? (
        <Overlay visible={open} sheet={full} onClose={() => usePanel.setState({ open: false })}>
          <View style={{ flex: 1 }}>{panel(() => usePanel.setState({ open: false }))}</View>
          <ReadingBar />
        </Overlay>
      ) : null}
      <PassageBar />
      {search ? (
        <Search within={search} onClose={() => usePanel.setState({ search: null })} />
      ) : null}
      <ApprovalTray />
    </SafeAreaView>
  );
}

type Icon = keyof typeof Ionicons.glyphMap;
const TABS: [string, string, Icon, Icon][] = [
  ['/', 'Home', 'home', 'home-outline'],
  ['/chats', 'Chats', 'chatbubbles', 'chatbubbles-outline'],
  ['/views', 'Views', 'grid', 'grid-outline'],
  ['/learn', 'Learn', 'school', 'school-outline'],
  ['/notebooks', 'Notebooks', 'book', 'book-outline'],
];

/** Home, Chats, Views, Learn, Notebooks. Search sits beside Settings at the top of Home (and ⌘K on a keyboard). */
function BottomNav() {
  const path = usePathname();
  const approvals = useLive((s) => s.approvals).length;
  const on = (href: string) =>
    href === '/'
      ? path === '/'
      : href === '/notebooks'
        ? path.startsWith('/notebooks') || path.startsWith('/note/')
        : path.startsWith(href);
  return (
    <View style={st.nav}>
      {TABS.map(([href, label, active, idle]) => (
        <Pressable
          key={href}
          onPress={() => router.navigate(href as never)}
          style={({ pressed }) => [st.tab, pressed && { opacity: 0.7 }]}
        >
          <View style={[st.tabIcon, on(href) && st.tabIconOn]}>
            <Ionicons name={on(href) ? active : idle} size={21} color={on(href) ? c.ink : c.ink3} />
            {href === '/' && approvals ? <View style={st.badge} /> : null}
          </View>
          <Text style={[st.tabText, on(href) && { color: c.ink }]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** The page's agent: a pill that says Chat, so it's clear what it opens. */
function Fab({ icon, onPress }: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel="Chat"
      style={({ pressed }) => [st.fab, pressed && { opacity: 0.8 }]}
    >
      <Ionicons name={icon} size={20} color={c.onAccent} />
      <Text style={st.fabText}>Chat</Text>
    </Pressable>
  );
}

function Overlay({
  visible,
  sheet,
  onClose,
  children,
}: {
  visible: boolean;
  /** Up from the bottom, with what it's about still showing above. */
  sheet?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { width, height } = useWindowDimensions();
  if (sheet)
    return (
      <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
        <Pressable
          aria-label="Close"
          style={{ flex: 1, backgroundColor: c.scrim }}
          onPress={onClose}
        />
        <SafeAreaView edges={['bottom']} style={[st.sheet, { height: height * 0.72 }]}>
          {children}
        </SafeAreaView>
      </Modal>
    );
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, flexDirection: 'row-reverse' }}>
        <SafeAreaView
          edges={['top', 'bottom']}
          style={{ width: Math.min(480, width), backgroundColor: c.side }}
        >
          {children}
        </SafeAreaView>
        <Pressable style={{ flex: 1, backgroundColor: c.scrim }} onPress={onClose} />
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  sheet: {
    backgroundColor: c.side,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: 'hidden',
    marginTop: -26,
  },
  dock: { borderLeftWidth: 1, borderLeftColor: c.rule },
  nav: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    borderTopWidth: 1,
    borderTopColor: c.rule,
    backgroundColor: c.canvas,
    paddingTop: 8,
    paddingBottom: 6,
  },
  tab: { alignItems: 'center', gap: 3, minWidth: 64 },
  tabIcon: {
    width: 52,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabIconOn: { backgroundColor: c.select },
  tabText: { fontFamily: f.ui, fontSize: 11, fontWeight: '500', color: c.ink3 },
  badge: {
    position: 'absolute',
    top: 3,
    right: 12,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.accent,
  },
  fabs: { position: 'absolute', right: 18, bottom: 86 },
  fabText: { fontFamily: f.medium, fontSize: 16, color: c.onAccent },
  fab: {
    height: 52,
    paddingHorizontal: 20,
    borderRadius: 26,
    backgroundColor: c.accent,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0px 4px 14px rgba(0,0,0,0.18)',
  },
});
