import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import type { Theme } from '../theme';
import { useTheme } from '../ThemeContext';

const DISK_SIZE = 56;
const HUB_SIZE = 26;
const SPIN_DURATION_MS = 2600;

type AutoPlayDiskButtonProps = {
  isPlaying: boolean;
  /** Greyed out and non-interactive until the first sentence audio is ready. */
  disabled?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
};

/** Round vinyl-style disk FAB; the disk grooves spin while read-all playback is active. */
export function AutoPlayDiskButton({
  isPlaying,
  disabled = false,
  onPress,
  accessibilityLabel,
}: AutoPlayDiskButtonProps) {
  const { theme, isDark } = useTheme();
  const styles = useMemo(() => createStyles(theme, isDark), [theme, isDark]);
  const spin = useRef(new Animated.Value(0)).current;
  const loopRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    if (!isPlaying || disabled) {
      loopRef.current?.stop();
      loopRef.current = null;
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: SPIN_DURATION_MS,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loopRef.current = loop;
    loop.start();
    return () => {
      loop.stop();
      loopRef.current = null;
      spin.setValue(0);
    };
  }, [isPlaying, disabled, spin]);

  const rotate = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      style={({ pressed }) => [
        styles.pressable,
        pressed && !disabled && styles.pressed,
        disabled && styles.disabled,
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: isPlaying, disabled }}
      accessibilityLabel={accessibilityLabel}
    >
      <View style={styles.diskShell}>
        <Animated.View
          pointerEvents="none"
          style={[styles.diskFace, { transform: [{ rotate }] }]}
        >
          <View style={styles.grooveOuter} />
          <View style={styles.grooveInner} />
          <View style={styles.sheenDot} />
          <View style={styles.sheenArc} />
        </Animated.View>
        <View style={styles.hub}>
          <Ionicons
            name={isPlaying ? 'pause' : 'play'}
            size={14}
            color={isDark ? theme.background : '#ffffff'}
            style={isPlaying ? undefined : styles.playIcon}
          />
        </View>
      </View>
    </Pressable>
  );
}

function createStyles(theme: Theme, isDark: boolean) {
  const shellColor = isDark ? '#0b120c' : '#2a1c16';
  const grooveColor = isDark
    ? 'rgba(0, 255, 136, 0.16)'
    : 'rgba(255, 255, 255, 0.14)';

  return StyleSheet.create({
    pressable: {
      borderRadius: DISK_SIZE / 2,
    },
    pressed: {
      opacity: 0.88,
      transform: [{ scale: 0.97 }],
    },
    disabled: {
      opacity: 0.38,
    },
    diskShell: {
      width: DISK_SIZE,
      height: DISK_SIZE,
      borderRadius: DISK_SIZE / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: shellColor,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark
        ? 'rgba(0, 255, 136, 0.4)'
        : 'rgba(139, 26, 26, 0.45)',
      ...Platform.select({
        ios: {
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: isDark ? 0.55 : 0.32,
          shadowRadius: 5,
        },
        android: {
          elevation: 6,
        },
        default: {},
      }),
    },
    diskFace: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: DISK_SIZE / 2,
    },
    grooveOuter: {
      position: 'absolute',
      top: 5,
      left: 5,
      right: 5,
      bottom: 5,
      borderRadius: DISK_SIZE / 2,
      borderWidth: 1,
      borderColor: grooveColor,
    },
    grooveInner: {
      position: 'absolute',
      top: 11,
      left: 11,
      right: 11,
      bottom: 11,
      borderRadius: DISK_SIZE / 2,
      borderWidth: 1,
      borderColor: grooveColor,
    },
    sheenDot: {
      position: 'absolute',
      top: 8,
      right: 13,
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: theme.accent,
      opacity: 0.9,
    },
    sheenArc: {
      position: 'absolute',
      bottom: 7,
      left: 15,
      width: 12,
      height: 12,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: isDark
        ? 'rgba(0, 255, 136, 0.35)'
        : 'rgba(255, 255, 255, 0.22)',
      borderTopColor: 'transparent',
      borderRightColor: 'transparent',
    },
    hub: {
      width: HUB_SIZE,
      height: HUB_SIZE,
      borderRadius: HUB_SIZE / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.accent,
      borderWidth: 2,
      borderColor: shellColor,
    },
    playIcon: {
      marginLeft: 2,
    },
  });
}
