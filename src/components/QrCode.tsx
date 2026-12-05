import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { toQR } from 'toqr';

interface QrCodeProps {
  value: string;
  size?: number;
}

/** Crisp SVG QR code inside a white quiet-zone frame for reliable camera scanning. */
export function QrCode({ value, size = 184 }: QrCodeProps) {
  const { total, path } = useMemo(() => {
    const matrix = toQR(value);
    const n = Math.round(Math.sqrt(matrix.length));
    const margin = 3;
    const cmds: string[] = [];
    for (let y = 0; y < n; y++) {
      const row = y * n;
      for (let x = 0; x < n; x++) {
        if (matrix[row + x]) {
          cmds.push(`M${x + margin} ${y + margin}h1v1h-1z`);
        }
      }
    }
    return { total: n + margin * 2, path: cmds.join('') };
  }, [value]);

  return (
    <View
      style={styles.frame}
      accessible
      accessibilityRole="image"
      accessibilityLabel="Family sharing QR code"
    >
      <Svg width={size} height={size} viewBox={`0 0 ${total} ${total}`}>
        <Rect width={total} height={total} fill="#FFFFFF" />
        <Path d={path} fill="#0F172A" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 8,
    overflow: 'hidden',
  },
});
