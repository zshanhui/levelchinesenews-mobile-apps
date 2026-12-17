import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
} from 'react-native';
import type { View } from 'react-native';
import { buildArticleShareUrl } from '../constants';
import { useTranslation } from '../i18n';
import type { Theme } from '../theme';
import { useTheme } from '../ThemeContext';

const BUTTON_SIZE = 36;
const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 } as const;
const MENU_WIDTH = 196;
const MENU_GAP = 6;
const SCREEN_MARGIN = 8;

export type ShareLinkButtonProps = {
  articleId: string;
  /** Original publisher article URL — offered as the second option when present. */
  sourceUrl?: string | null;
};

/**
 * Globe button in the article header. Opens a dropdown menu anchored under the
 * button: the LCN web reader or the original publisher's article.
 */
export function ShareLinkButton({ articleId, sourceUrl }: ShareLinkButtonProps) {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const buttonRef = useRef<View>(null);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [optionsVisible, setOptionsVisible] = useState(false);

  const closeMenu = useCallback(() => setOptionsVisible(false), []);

  const openMenu = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    const node = buttonRef.current;
    if (!node) {
      setMenuPos({ x: SCREEN_MARGIN, y: 120 });
      setOptionsVisible(true);
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      // Right-align the menu with the globe button, clamped to the screen.
      const rightAligned = x + width - MENU_WIDTH;
      const left = Math.max(
        SCREEN_MARGIN,
        Math.min(rightAligned, windowWidth - MENU_WIDTH - SCREEN_MARGIN),
      );
      setMenuPos({ x: left, y: y + height + MENU_GAP });
      setOptionsVisible(true);
    });
  }, [windowWidth]);

  const openOption = useCallback((url: string) => {
    setOptionsVisible(false);
    void Haptics.selectionAsync().catch(() => {});
    router.push({ pathname: '/browser', params: { url } });
  }, []);

  const webReaderUrl = buildArticleShareUrl(articleId);

  return (
    <>
      <Pressable
        ref={buttonRef}
        onPress={openMenu}
        hitSlop={HIT_SLOP}
        style={({ pressed }) => [
          styles.button,
          pressed && styles.buttonPressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('openArticleOptions')}
      >
        <Ionicons name="globe-outline" size={24} color={theme.accent} />
      </Pressable>
      <Modal
        visible={optionsVisible}
        transparent
        animationType="fade"
        onRequestClose={closeMenu}
      >
        <Pressable style={styles.overlay} onPress={closeMenu}>
          {menuPos ? (
            <Pressable
              style={[styles.menu, { left: menuPos.x, top: menuPos.y }]}
              onPress={() => {}}
            >
              <Pressable
                style={({ pressed }) => [
                  styles.option,
                  pressed && styles.optionPressed,
                ]}
                onPress={() => openOption(webReaderUrl)}
                accessibilityRole="button"
                accessibilityLabel={t('webReader')}
              >
                <Ionicons name="globe-outline" size={18} color={theme.accent} />
                <Text style={styles.optionLabel}>{t('webReader')}</Text>
              </Pressable>
              {sourceUrl ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.option,
                    styles.optionLast,
                    pressed && styles.optionPressed,
                  ]}
                  onPress={() => openOption(sourceUrl)}
                  accessibilityRole="button"
                  accessibilityLabel={t('originalSource')}
                >
                  <Ionicons
                    name="document-text-outline"
                    size={18}
                    color={theme.accent}
                  />
                  <Text style={styles.optionLabel}>{t('originalSource')}</Text>
                </Pressable>
              ) : null}
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

function createStyles(theme: Theme) {
  return StyleSheet.create({
    button: {
      flexShrink: 0,
      width: BUTTON_SIZE,
      height: BUTTON_SIZE,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.surfaceElevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
    },
    buttonPressed: {
      opacity: 0.82,
    },
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.08)',
    },
    menu: {
      position: 'absolute',
      width: MENU_WIDTH,
      borderRadius: 10,
      overflow: 'hidden',
      backgroundColor: theme.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      ...Platform.select({
        ios: {
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.22,
          shadowRadius: 10,
        },
        android: {
          elevation: 8,
        },
        default: {},
      }),
    },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.border,
    },
    optionLast: {
      borderBottomWidth: 0,
    },
    optionPressed: {
      backgroundColor: theme.etchedBg,
    },
    optionLabel: {
      fontSize: 15,
      color: theme.text,
    },
  });
}
