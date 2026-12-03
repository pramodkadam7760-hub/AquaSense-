// Tank setup, step "When to start and stop": drag the orange Start and green Stop lines on the
// animated tank. A touch grabs the nearer line; lines snap to 5 % and keep the controller's limits
// (start 5–80, stop 50–100, at least 15 % apart). Screen readers get two adjustable controls.
// Until the first touch a demo loops: water falls to orange → pump ON → fills to green → pump OFF.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PanResponder, StyleSheet, Text, View } from 'react-native';

import { FlatTank } from '@/components/FlatTank';
import { levelY, FLAT_TANK } from '@/lib/flatTankGeometry';
import { dragLevels, flatTankPctFromY, nearerHandle, type LevelHandle } from '@/lib/setupGeometry';
import { useTheme } from '@/theme';

const TANK_W = 180;
const TANK_H = TANK_W * (FLAT_TANK.viewH / FLAT_TANK.viewW);

export function LevelsPicker({
  startPct,
  stopPct,
  levelPct,
  onChange,
  onDragging,
}: {
  startPct: number;
  stopPct: number;
  /** Current water (estimate), or null. */
  levelPct: number | null;
  onChange: (levels: { startPct: number; stopPct: number }) => void;
  onDragging?: (dragging: boolean) => void;
}) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const [grabbed, setGrabbed] = useState<LevelHandle | null>(null);

  // ---- demo: how the two lines work, until the customer touches the tank -----------------
  const [demoOn, setDemoOn] = useState(true);
  const [demo, setDemo] = useState({ level: stopPct, pumping: false });
  useEffect(() => {
    if (!demoOn) return;
    const phases = [
      { level: stopPct, pumping: false, ms: 1500 }, // full, pump off
      { level: startPct, pumping: false, ms: 1700 }, // the house uses water
      { level: startPct, pumping: true, ms: 800 }, // orange line: pump ON
      { level: stopPct, pumping: true, ms: 1800 }, // fills up
      { level: stopPct, pumping: false, ms: 1200 }, // green line: pump OFF
    ];
    let i = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      const ph = phases[i % phases.length]!;
      setDemo({ level: ph.level, pumping: ph.pumping });
      i += 1;
      timer = setTimeout(next, ph.ms);
    };
    next();
    return () => clearTimeout(timer);
  }, [demoOn, startPct, stopPct]);
  const toPx = (pct: number) => (levelY(pct) * TANK_W) / FLAT_TANK.viewW;

  // Created once; reads the latest props through `latest` (updated after each render) and keeps
  // the lines being dragged in `drag`, so a fast swipe never works from an old value.
  const latest = useRef({ startPct, stopPct, onChange, onDragging });
  useEffect(() => {
    latest.current = { startPct, stopPct, onChange, onDragging };
  });
  const drag = useRef({ y0: 0, handle: 'start' as LevelHandle, levels: { startPct, stopPct } });
  // The refs below are read only inside the touch handlers (allowed), not while rendering;
  // the rule cannot tell, because the handlers are created in this initializer.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() => {
    const apply = (px: number) => {
      const cur = drag.current.levels;
      const next = dragLevels(drag.current.handle, flatTankPctFromY(px, TANK_W), cur);
      if (next.startPct !== cur.startPct || next.stopPct !== cur.stopPct) {
        drag.current.levels = next;
        void Haptics.selectionAsync().catch(() => undefined);
        latest.current.onChange(next);
      }
    };
    const end = () => {
      setGrabbed(null);
      latest.current.onDragging?.(false);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        setDemoOn(false);
        const { startPct: s0, stopPct: p0 } = latest.current;
        drag.current.y0 = e.nativeEvent.locationY;
        drag.current.levels = { startPct: s0, stopPct: p0 };
        drag.current.handle = nearerHandle(flatTankPctFromY(drag.current.y0, TANK_W), s0, p0);
        setGrabbed(drag.current.handle);
        latest.current.onDragging?.(true);
        apply(drag.current.y0);
      },
      onPanResponderMove: (_e, g) => apply(drag.current.y0 + g.dy),
      onPanResponderRelease: end,
      onPanResponderTerminate: end,
    });
  });

  const pill = (which: LevelHandle, pct: number, color: string, label: string) => (
    <View
      key={which}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: `${pct} %` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) =>
        onChange(
          dragLevels(which, pct + (e.nativeEvent.actionName === 'increment' ? 5 : -5), {
            startPct,
            stopPct,
          }),
        )
      }
      style={[
        styles.pill,
        {
          top: toPx(pct) - 14,
          backgroundColor: color,
          transform: [{ scale: grabbed === which ? 1.08 : 1 }],
        },
      ]}
    >
      <Text style={[typography.caption, styles.pillText]}>
        {label} {pct} %
      </Text>
    </View>
  );

  return (
    <View style={styles.row}>
      <View style={{ width: TANK_W, height: TANK_H }}>
        <FlatTank
          level={demoOn ? demo.level : levelPct}
          pumping={demoOn && demo.pumping}
          width={TANK_W}
          startPct={startPct}
          stopPct={stopPct}
        />
        <View style={StyleSheet.absoluteFill} {...pan.panHandlers} />
      </View>
      <View style={[styles.labels, { height: TANK_H }]}>
        {pill('stop', stopPct, colors.stopLine, t('settings.stopLevel'))}
        {pill('start', startPct, colors.refillLine, t('settings.startLevel'))}
        {demoOn && (
          <View
            accessibilityLiveRegion="polite"
            style={[
              styles.pumpChip,
              { backgroundColor: demo.pumping ? colors.success : colors.surfaceAlt },
            ]}
          >
            <MaterialCommunityIcons
              name={demo.pumping ? 'water-pump' : 'water-pump-off'}
              size={18}
              color={demo.pumping ? '#FFFFFF' : colors.textMuted}
            />
            <Text
              style={[
                typography.caption,
                styles.pumpText,
                { color: demo.pumping ? '#FFFFFF' : colors.textMuted },
              ]}
            >
              {demo.pumping ? t('setup.pumpOn') : t('setup.pumpOff')}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', gap: 4 },
  labels: { width: 118, position: 'relative' },
  pill: {
    position: 'absolute',
    left: 0,
    minHeight: 28,
    borderRadius: 14,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  pillText: { color: '#FFFFFF', fontWeight: '700' },
  pumpChip: {
    position: 'absolute',
    left: 0,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  pumpText: { fontWeight: '700' },
});
