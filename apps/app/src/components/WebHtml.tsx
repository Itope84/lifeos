import { createElement, useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';

/**
 * A self-contained HTML document drawn in the page at its own height: a sandboxed iframe on the web, a WebView in
 * the Android app. The document reports its height; nothing else crosses back.
 */
export function WebHtml({
  doc,
  title,
  baseUrl,
  initial = 120,
}: {
  /** A full document; call reportHeight() is added for you. */
  doc: string;
  title: string;
  /** Where relative URLs (e.g. /vendor/…) resolve, in the app. */
  baseUrl?: string;
  initial?: number;
}) {
  const id = useRef(Math.random().toString(36).slice(2));
  const [height, setHeight] = useState(initial);
  const clamp = (h: number) => Math.min(2400, Math.max(24, Math.ceil(h)));
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const on = (e: MessageEvent) => {
      const m = e.data as { lifeosBlock?: string; height?: number };
      if (m?.lifeosBlock === id.current && typeof m.height === 'number') setHeight(clamp(m.height));
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  const reporter = `<script>(function(){var s=function(){var b=document.body,h=Math.max(document.documentElement.getBoundingClientRect().height,b?b.offsetTop+b.scrollHeight:0);${
    Platform.OS === 'web'
      ? `parent.postMessage({lifeosBlock:'${id.current}',height:h},'*')`
      : 'window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(String(h))'
  }};addEventListener('load',function(){s();new ResizeObserver(s).observe(document.body)});setTimeout(s,50)})()</script>`;
  const full = doc.includes('</head>')
    ? doc.replace('</head>', `${reporter}</head>`)
    : reporter + doc;
  if (Platform.OS === 'web')
    return createElement('iframe', {
      sandbox: 'allow-scripts',
      srcDoc: full,
      title,
      style: { border: 0, width: '100%', height, display: 'block', background: 'transparent' },
    });
  return (
    <View style={{ height }}>
      <WebView
        source={{ html: full, ...(baseUrl ? { baseUrl } : {}) }}
        originWhitelist={['*']}
        scrollEnabled={false}
        style={{ backgroundColor: 'transparent' }}
        onMessage={(e) => {
          const h = Number(e.nativeEvent.data);
          if (Number.isFinite(h)) setHeight(clamp(h));
        }}
        setSupportMultipleWindows={false}
        javaScriptEnabled
        androidLayerType="hardware"
      />
    </View>
  );
}
