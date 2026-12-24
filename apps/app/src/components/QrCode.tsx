import QRCode from 'qrcode';
import { useMemo } from 'react';
import { View } from 'react-native';

/** A QR code drawn with plain views (works on the web and in the Android app; no canvas or SVG needed). */
export function QrCode({ value, size = 240 }: { value: string; size?: number }) {
  const m = useMemo(() => QRCode.create(value, { errorCorrectionLevel: 'M' }).modules, [value]);
  const n = m.size;
  const cell = Math.floor(size / (n + 4));
  const rows = useMemo(
    () => Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => !!m.get(y, x))),
    [m, n],
  );
  return (
    <View
      style={{ backgroundColor: '#fff', padding: cell * 2, borderRadius: 12, alignSelf: 'center' }}
    >
      {rows.map((r, y) => (
        <View key={y} style={{ flexDirection: 'row' }}>
          {r.map((on, x) => (
            <View
              key={x}
              style={{ width: cell, height: cell, backgroundColor: on ? '#000' : '#fff' }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
