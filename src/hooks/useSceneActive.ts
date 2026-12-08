import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * True only while this screen is focused AND the app is in the foreground.
 * Used to pause SVG animations and the gravity sensor without unsubscribing live Firebase data.
 */
export function useSceneActive(): boolean {
  const [focused, setFocused] = useState(true);
  const [foreground, setForeground] = useState(() => AppState.currentState === 'active');

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setForeground(next === 'active');
    });
    return () => sub.remove();
  }, []);

  return focused && foreground;
}
