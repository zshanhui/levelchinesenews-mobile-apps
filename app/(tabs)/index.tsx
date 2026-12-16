import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ALL_TECH_TOPIC_KEY, articleTopicDisplayLabel } from '../../lib/articleTopicLabels';
import { useTranslation } from '../../lib/i18n';
import { useNativeLanguage } from '../../lib/NativeLanguageContext';
import { generateArticleSummary } from '../../lib/api';
import type { ArticleListItem } from '../../lib/types';
import {
  ActivityIndicator,
  FlatList,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { ArticleListFilterShelve } from '../../lib/components/ArticleListFilterShelve';
import { ArticleListSkeleton } from '../../lib/components/ArticleListSkeleton';
import { CacheIndicator } from '../../lib/components/CacheIndicator';
import { ArticleCard } from '../../lib/components/ArticleCard';
import {
  getReadStatesForArticleIds,
  listSavedArticles,
  migrateFromAsyncStorageIfNeeded,
  upsertSavedArticle,
  type SavedArticleWithMeta,
} from '../../lib/savedArticlesDb';
import type { ArticleLengthBucket } from '../../lib/articleLength';
import { useFont } from '../../lib/FontContext';
import { useArticleTopics } from '../../lib/useArticleTopics';
import { useArticles } from '../../lib/useArticles';
import type { Theme } from '../../lib/theme';
import { useTheme } from '../../lib/ThemeContext';

const translationInFlight = new Map<string, Promise<ArticleListItem | null>>();

type ArticleListView = 'latest' | 'mine' | 'simplified' | 'tech';

const ARTICLE_LIST_VIEWS: {
  key: ArticleListView;
  labelKey?: 'articleListLatest' | 'articleListMine' | 'articleListSimplified';
}[] = [
  { key: 'latest', labelKey: 'articleListLatest' },
  { key: 'mine', labelKey: 'articleListMine' },
  { key: 'simplified', labelKey: 'articleListSimplified' },
  { key: 'tech' },
];

const VIEW_SWITCH_LOADING_MS = 500;

type HeaderRightProps = {
  listView: ArticleListView;
  usingCache: boolean;
  cachedAt: string | null;
  openFilterSheet: () => void;
  filterActive: boolean;
  headerRightRowStyle: StyleProp<ViewStyle>;
  filterButtonStyle: StyleProp<ViewStyle>;
  accentColor: string;
};

/** Built outside the screen so the header renderer is not a nested component. */
function makeHeaderRight({
  listView,
  usingCache,
  cachedAt,
  openFilterSheet,
  filterActive,
  headerRightRowStyle,
  filterButtonStyle,
  accentColor,
}: HeaderRightProps) {
  return function HeaderRight() {
    return (
      <View style={headerRightRowStyle}>
        {listView === 'latest' && usingCache && cachedAt ? (
          <CacheIndicator cachedAt={cachedAt} />
        ) : null}
        <Pressable
          style={filterButtonStyle}
          onPress={openFilterSheet}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Open article filters"
        >
          <Ionicons
            name={filterActive ? 'options' : 'options-outline'}
            size={22}
            color={accentColor}
          />
        </Pressable>
      </View>
    );
  };
}

const listStyles = StyleSheet.create({
  separator: { height: 2 },
});

/** Module-level so FlatList sees a stable component type across renders. */
function ListSeparator() {
  return <View style={listStyles.separator} />;
}

export default function ArticlesListScreen() {
  const { theme } = useTheme();
  const { nativeLanguage } = useNativeLanguage();
  const { fancyDisplayFontStyle } = useFont();
  const { t } = useTranslation();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const navigation = useNavigation();
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [topicFilterTags, setTopicFilterTags] = useState<string[] | null>(null);
  const [activeTopicKey, setActiveTopicKey] = useState<string | null>(null);
  const [lengthFilter, setLengthFilter] = useState<ArticleLengthBucket | null>(
    null,
  );
  const [simplifiedFilter, setSimplifiedFilter] = useState(false);
  const topicCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { tag: tagParam } = useLocalSearchParams<{ tag?: string | string[] }>();
  const appliedTagParamRef = useRef<string | null>(null);

  useEffect(() => {
    const raw = Array.isArray(tagParam) ? tagParam[0] : tagParam;
    const tag = raw?.trim() ?? '';
    if (!tag) {
      appliedTagParamRef.current = null;
      return;
    }
    if (appliedTagParamRef.current === tag) return;
    appliedTagParamRef.current = tag;
    setActiveTopicKey(tag);
    setTopicFilterTags([tag]);
    setSimplifiedFilter(false);
    router.setParams({ tag: undefined });
  }, [tagParam]);

  const {
    items,
    orderBy,
    setOrderBy,
    sortReloading,
    loading,
    refreshing,
    loadingMore,
    error,
    hasMore,
    usingCache,
    cachedAt,
    loadInitial,
    refresh,
    loadMore,
    updateArticle,
  } = useArticles(topicFilterTags, lengthFilter, simplifiedFilter);
  const {
    topics,
    loading: topicsLoading,
    refetch: refetchTopics,
  } = useArticleTopics();
  const topicsRef = useRef(topics);
  topicsRef.current = topics;
  const topicsLoadingRef = useRef(topicsLoading);
  topicsLoadingRef.current = topicsLoading;

  const [readByArticleId, setReadByArticleId] = useState<Record<string, boolean>>(
    {},
  );
  const [listView, setListView] = useState<ArticleListView>('latest');
  const [viewSwitching, setViewSwitching] = useState(false);
  const [savedUnread, setSavedUnread] = useState<SavedArticleWithMeta[]>([]);
  const [savedReady, setSavedReady] = useState(false);
  const [savedRefreshing, setSavedRefreshing] = useState(false);
  const [savedLoadError, setSavedLoadError] = useState<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const savedUnreadRef = useRef(savedUnread);
  savedUnreadRef.current = savedUnread;
  const listViewRef = useRef(listView);
  listViewRef.current = listView;
  const viewSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const filterActive =
    (topicFilterTags !== null && topicFilterTags.length > 0) ||
    lengthFilter != null ||
    simplifiedFilter;

  const openFilterSheet = useCallback(() => {
    setFilterSheetOpen(true);
  }, []);

  const closeFilterSheet = useCallback(() => {
    setFilterSheetOpen(false);
  }, []);

  const clearTopicFilter = useCallback(() => {
    setActiveTopicKey(null);
    setTopicFilterTags(null);
    if (topicCloseTimerRef.current) {
      clearTimeout(topicCloseTimerRef.current);
      topicCloseTimerRef.current = null;
    }
  }, []);

  const selectListView = useCallback((
    key: ArticleListView,
    opts?: { keepSheet?: boolean },
  ) => {
    if (key === 'simplified') {
      setSimplifiedFilter(true);
      clearTopicFilter();
      setLengthFilter(null);
    } else if (key === 'tech') {
      setSimplifiedFilter(false);
      const tags = topicsRef.current?.[ALL_TECH_TOPIC_KEY];
      if (tags?.length) {
        setActiveTopicKey(ALL_TECH_TOPIC_KEY);
        setTopicFilterTags(tags);
      } else {
        // Topic tags missing: drop any stale topic filter and retry the topics request.
        clearTopicFilter();
        setActiveTopicKey(ALL_TECH_TOPIC_KEY);
        if (!topicsLoadingRef.current) void refetchTopics();
      }
    } else if (key === 'latest') {
      setSimplifiedFilter(false);
      if (listViewRef.current === 'tech') clearTopicFilter();
    }
    if (key === listViewRef.current) return;
    void Haptics.selectionAsync().catch(() => {});
    if (key !== 'latest' && !opts?.keepSheet) closeFilterSheet();
    listViewRef.current = key;
    setListView(key);
    setViewSwitching(true);
    if (viewSwitchTimerRef.current) clearTimeout(viewSwitchTimerRef.current);
    viewSwitchTimerRef.current = setTimeout(() => {
      viewSwitchTimerRef.current = null;
      setViewSwitching(false);
    }, VIEW_SWITCH_LOADING_MS);
  }, [clearTopicFilter, closeFilterSheet, refetchTopics]);

  const listSwipeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: (_, g) => {
          const index = ARTICLE_LIST_VIEWS.findIndex(
            (view) => view.key === listViewRef.current,
          );
          if (index < 0) return;
          // Pulling the list left opens the view on its right.
          const toTheRight = g.dx < -48 || (g.vx < -0.55 && g.dx < -16);
          const toTheLeft = g.dx > 48 || (g.vx > 0.55 && g.dx > 16);
          if (toTheRight && index < ARTICLE_LIST_VIEWS.length - 1) {
            selectListView(ARTICLE_LIST_VIEWS[index + 1].key);
          } else if (toTheLeft && index > 0) {
            selectListView(ARTICLE_LIST_VIEWS[index - 1].key);
          }
        },
      }),
    [selectListView],
  );

  useEffect(() => {
    return () => {
      if (topicCloseTimerRef.current) {
        clearTimeout(topicCloseTimerRef.current);
      }
      if (viewSwitchTimerRef.current) {
        clearTimeout(viewSwitchTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (listView !== 'tech') return;
    const tags = topics?.[ALL_TECH_TOPIC_KEY];
    if (!tags?.length) return;
    setActiveTopicKey(ALL_TECH_TOPIC_KEY);
    setSimplifiedFilter(false);
    setTopicFilterTags((prev) =>
      prev &&
      prev.length === tags.length &&
      prev.every((tag, i) => tag === tags[i])
        ? prev
        : tags,
    );
  }, [listView, topics]);

  const onTopicSelect = useCallback(
    (topicKey: string, tags: string[]) => {
      const topicActive =
        topicFilterTags !== null && topicFilterTags.length > 0;
      if (topicKey === ALL_TECH_TOPIC_KEY) {
        if (topicActive && activeTopicKey === topicKey) {
          selectListView('latest');
          clearTopicFilter();
          closeFilterSheet();
          return;
        }
        selectListView('tech');
        closeFilterSheet();
        return;
      }
      selectListView('latest');
      if (topicActive && activeTopicKey === topicKey) {
        clearTopicFilter();
        closeFilterSheet();
        return;
      }
      setSimplifiedFilter(false);
      setActiveTopicKey(topicKey);
      setTopicFilterTags(tags);
      if (topicCloseTimerRef.current) {
        clearTimeout(topicCloseTimerRef.current);
      }
      topicCloseTimerRef.current = setTimeout(() => {
        topicCloseTimerRef.current = null;
        closeFilterSheet();
      }, 1000);
    },
    [activeTopicKey, clearTopicFilter, closeFilterSheet, selectListView, topicFilterTags],
  );

  const onSelectLength = useCallback((bucket: ArticleLengthBucket) => {
    if (listViewRef.current !== 'tech') selectListView('latest');
    const turningOff = lengthFilter === bucket;
    setLengthFilter(turningOff ? null : bucket);
    if (!turningOff) setSimplifiedFilter(false);
  }, [lengthFilter, selectListView]);

  const onToggleSimplified = useCallback(() => {
    if (simplifiedFilter) {
      selectListView('latest', { keepSheet: true });
    } else {
      selectListView('simplified', { keepSheet: true });
    }
  }, [selectListView, simplifiedFilter]);

  const refreshReadStatesForCurrentItems = useCallback(async () => {
    const ids = itemsRef.current.map((i) => i.id);
    if (ids.length === 0) {
      setReadByArticleId({});
      return;
    }
    try {
      const map = await getReadStatesForArticleIds(ids);
      const next: Record<string, boolean> = {};
      for (const [id, read] of map) {
        next[id] = read;
      }
      setReadByArticleId(next);
    } catch {
      setReadByArticleId({});
    }
  }, []);

  useEffect(() => {
    void refreshReadStatesForCurrentItems();
  }, [items, refreshReadStatesForCurrentItems]);

  const loadSavedUnread = useCallback(async () => {
    try {
      await migrateFromAsyncStorageIfNeeded();
      const list = await listSavedArticles();
      setSavedUnread(list.filter((entry) => !entry.read));
      setSavedLoadError(null);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setSavedLoadError(message);
    } finally {
      setSavedReady(true);
    }
  }, []);

  const onRefreshSaved = useCallback(async () => {
    setSavedRefreshing(true);
    try {
      await loadSavedUnread();
    } finally {
      setSavedRefreshing(false);
    }
  }, [loadSavedUnread]);

  const onRequestTranslation = useCallback(
    async (articleId: string): Promise<ArticleListItem | null> => {
      const existing = translationInFlight.get(articleId);
      if (existing) return existing;

      const promise = (async () => {
        try {
          const updated = await generateArticleSummary(articleId);
          updateArticle(articleId, updated);
          const saved = savedUnreadRef.current.some(
            (entry) => entry.item.id === articleId,
          );
          if (saved) {
            setSavedUnread((prev) =>
              prev.map((entry) =>
                entry.item.id === articleId ? { ...entry, item: updated } : entry,
              ),
            );
            void upsertSavedArticle(updated);
          }
          return updated;
        } catch {
          return null;
        } finally {
          translationInFlight.delete(articleId);
        }
      })();

      translationInFlight.set(articleId, promise);
      return promise;
    },
    [updateArticle],
  );

  const renderHeaderRight = useMemo(
    () =>
      makeHeaderRight({
        listView,
        usingCache,
        cachedAt,
        openFilterSheet,
        filterActive,
        headerRightRowStyle: styles.headerRightRow,
        filterButtonStyle: styles.filterHeaderButton,
        accentColor: theme.accent,
      }),
    [
      usingCache,
      cachedAt,
      openFilterSheet,
      filterActive,
      styles.filterHeaderButton,
      styles.headerRightRow,
      theme.accent,
      listView,
    ],
  );

  useLayoutEffect(() => {
    navigation.setOptions({ headerRight: renderHeaderRight });
  }, [navigation, renderHeaderRight]);

  useFocusEffect(
    useCallback(() => {
      if (itemsRef.current.length === 0) {
        void loadInitial();
      }
      void refreshReadStatesForCurrentItems();
      void loadSavedUnread();
    }, [loadInitial, refreshReadStatesForCurrentItems, loadSavedUnread]),
  );

  const onOpenArticle = useCallback((item: ArticleListItem) => {
    const open = () => {
      router.push(`/article/${item.id}`);
    };
    if (readByArticleId[item.id] ?? false) {
      open();
      return;
    }
    void upsertSavedArticle(item).then(open, open);
  }, [readByArticleId]);

  const techTags = topics?.[ALL_TECH_TOPIC_KEY] ?? null;
  const techTagsUnavailable =
    listView === 'tech' && !topicsLoading && !techTags?.length;
  const techTagsPending =
    listView === 'tech' && topicsLoading && !techTags?.length;

  const showListSkeleton =
    (loading && items.length === 0) ||
    sortReloading ||
    refreshing ||
    techTagsPending;

  const activeFilterLabel = useMemo(() => {
    if (!activeTopicKey || !topicFilterTags?.length) return null;
    return articleTopicDisplayLabel(activeTopicKey, nativeLanguage);
  }, [activeTopicKey, nativeLanguage, topicFilterTags]);

  const activeFilterChip = activeFilterLabel && listView !== 'tech' ? (
    <View style={styles.activeFilterRow}>
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync().catch(() => {});
          clearTopicFilter();
        }}
        style={({ pressed }) => [
          styles.activeFilterChip,
          pressed && styles.activeFilterChipPressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel={activeFilterLabel}
      >
        <Text style={styles.activeFilterLabel}>{activeFilterLabel}</Text>
        <Ionicons name="close" size={14} color={theme.accent} />
      </Pressable>
    </View>
  ) : null;

  const filterShelve = (
    <ArticleListFilterShelve
      visible={filterSheetOpen}
      onRequestClose={closeFilterSheet}
      orderBy={orderBy}
      onSelectOrderBy={(next) => {
        if (listViewRef.current === 'mine') {
          selectListView(
            simplifiedFilter
              ? 'simplified'
              : activeTopicKey === ALL_TECH_TOPIC_KEY
                ? 'tech'
                : 'latest',
          );
        }
        void setOrderBy(next);
        closeFilterSheet();
      }}
      lengthFilter={lengthFilter}
      onSelectLength={onSelectLength}
      activeTopicKey={activeTopicKey}
      onTopicSelect={onTopicSelect}
      simplified={simplifiedFilter}
      onToggleSimplified={onToggleSimplified}
    />
  );

  const listBody = showListSkeleton ? (
    <ArticleListSkeleton />
  ) : techTagsUnavailable ? (
    <View style={styles.centerContainer}>
      <Ionicons name="pricetags-outline" size={48} color={theme.textMuted} />
      <Text style={styles.emptyTitle}>{t('topicFilterTagsUnavailable')}</Text>
      <Text style={styles.emptySubtitle}>
        {t('topicFilterTagsUnavailableHint')}
      </Text>
      <Pressable
        style={styles.retryButton}
        onPress={() => {
          selectListView('latest');
          void refresh();
        }}
        accessibilityRole="button"
        accessibilityLabel={t('loadLatestFeed')}
      >
        <Text style={styles.retryButtonText}>{t('loadLatestFeed')}</Text>
      </Pressable>
    </View>
  ) : error && items.length === 0 ? (
    <View style={styles.centerContainer}>
      <Ionicons name="cloud-offline-outline" size={48} color={theme.textMuted} />
      <Text style={styles.errorText}>{error}</Text>
      <Pressable style={styles.retryButton} onPress={loadInitial}>
        <Text style={styles.retryButtonText}>{t('retry')}</Text>
      </Pressable>
    </View>
  ) : (
    <FlatList
      style={styles.list}
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={({ item, index }) => (
        <ArticleCard
          item={item}
          index={index}
          read={readByArticleId[item.id] ?? false}
          onPress={() => onOpenArticle(item)}
          onRequestTranslation={onRequestTranslation}
        />
      )}
      contentContainerStyle={styles.listContent}
      ItemSeparatorComponent={ListSeparator}
      ListEmptyComponent={
        <View style={styles.emptyContainer}>
          <Ionicons name="newspaper-outline" size={64} color={theme.textMuted} />
          <Text style={styles.emptyTitle}>{t('noArticlesYet')}</Text>
          <Text style={styles.emptySubtitle}>
            {t('addArticlesHint')}
          </Text>
        </View>
      }
      ListFooterComponent={
        items.length > 0 && hasMore ? (
          <View style={styles.footer}>
            <Pressable
              style={({ pressed }) => [
                styles.loadMoreButton,
                loadingMore && styles.loadMoreButtonDisabled,
                pressed && !loadingMore && styles.loadMoreButtonPressed,
              ]}
              onPress={() => loadMore()}
              disabled={loadingMore}
              accessibilityRole="button"
              accessibilityState={{ busy: loadingMore }}
              accessibilityLabel={t('loadMore')}
            >
              {loadingMore ? (
                <ActivityIndicator size="small" color={theme.accent} />
              ) : (
                <Text style={[styles.loadMoreButtonText, fancyDisplayFontStyle]}>
                  {t('loadMore')}
                </Text>
              )}
            </Pressable>
          </View>
        ) : null
      }
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={theme.accent}
        />
      }
      showsVerticalScrollIndicator={false}
    />
  );

  const hideClosedShelve =
    showListSkeleton || (Boolean(error) && items.length === 0);

  const viewSwitcher = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.viewSwitchScroll}
      contentContainerStyle={styles.viewSwitchRow}
    >
      {ARTICLE_LIST_VIEWS.map(({ key, labelKey }) => {
        const selected = listView === key;
        const label =
          key === 'tech'
            ? articleTopicDisplayLabel(ALL_TECH_TOPIC_KEY, nativeLanguage)
            : t(labelKey!);
        return (
          <Pressable
            key={key}
            style={({ pressed }) => [
              styles.viewSwitchButton,
              pressed && styles.viewSwitchButtonPressed,
            ]}
            onPress={() => selectListView(key)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={label}
          >
            <Text
              style={[
                styles.viewSwitchLabel,
                selected && styles.viewSwitchLabelActive,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );

  const myArticlesBody =
    !savedReady ? (
      <ArticleListSkeleton />
    ) : savedLoadError && savedUnread.length === 0 ? (
      <View style={styles.centerContainer}>
        <Ionicons name="cloud-offline-outline" size={48} color={theme.textMuted} />
        <Text style={styles.errorText}>{t('savedArticlesLoadFailed')}</Text>
        <Pressable style={styles.retryButton} onPress={() => void loadSavedUnread()}>
          <Text style={styles.retryButtonText}>{t('retry')}</Text>
        </Pressable>
      </View>
    ) : (
      <FlatList
        style={styles.list}
        data={savedUnread}
        keyExtractor={(entry) => entry.item.id}
        renderItem={({ item: entry, index }) => (
          <ArticleCard
            item={entry.item}
            index={index}
            read={false}
            bookmarkSentencePosition={entry.bookmarkSentencePosition}
            onPress={() => router.push(`/article/${entry.item.id}`)}
            onRequestTranslation={onRequestTranslation}
          />
        )}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={ListSeparator}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="newspaper-outline" size={64} color={theme.textMuted} />
            <Text style={styles.emptyTitle}>{t('myArticlesFilterEmptyUnread')}</Text>
          </View>
        }
        refreshControl={
          <RefreshControl
            refreshing={savedRefreshing}
            onRefresh={() => void onRefreshSaved()}
            tintColor={theme.accent}
          />
        }
        showsVerticalScrollIndicator={false}
      />
    );

  return (
    <View style={styles.screen}>
      {viewSwitcher}
      <View style={styles.listPaneHost} {...listSwipeResponder.panHandlers}>
        <View style={[styles.listPane, listView === 'mine' && styles.listPaneHidden]}>
          {activeFilterChip}
          {listBody}
        </View>
        <View style={[styles.listPane, listView !== 'mine' && styles.listPaneHidden]}>
          {myArticlesBody}
        </View>
        {viewSwitching ? (
          <View style={styles.viewSwitchOverlay}>
            <ArticleListSkeleton />
          </View>
        ) : null}
      </View>
      {hideClosedShelve && !filterSheetOpen ? null : filterShelve}
    </View>
  );
}

function createStyles(theme: Theme) {
  return StyleSheet.create({
  headerRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginRight: 12,
  },
  filterHeaderButton: {
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  centerContainer: {
    flex: 1,
    backgroundColor: theme.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorText: {
    marginTop: 12,
    fontSize: 16,
    color: theme.error,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 16,
    paddingVertical: 10,
    paddingHorizontal: 24,
    backgroundColor: theme.accent,
    borderRadius: 8,
  },
  retryButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  screen: {
    flex: 1,
    backgroundColor: theme.background,
  },
  listPaneHost: {
    flex: 1,
  },
  viewSwitchOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: theme.background,
  },
  listPane: {
    flex: 1,
  },
  listPaneHidden: {
    display: 'none',
  },
  viewSwitchScroll: {
    flexGrow: 0,
    backgroundColor: theme.background,
  },
  viewSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
  },
  viewSwitchButton: {
    paddingVertical: 6,
  },
  viewSwitchButtonPressed: {
    opacity: 0.55,
  },
  viewSwitchLabel: {
    fontSize: 16,
    fontWeight: '500',
    color: theme.textMuted,
  },
  viewSwitchLabelActive: {
    color: theme.text,
    fontWeight: '600',
  },
  activeFilterRow: {
    flexDirection: 'row',
    paddingTop: 10,
    paddingBottom: 2,
    paddingHorizontal: 12,
  },
  activeFilterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingLeft: 12,
    paddingRight: 8,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.accent,
    backgroundColor: theme.etchedBg,
  },
  activeFilterChipPressed: {
    opacity: 0.82,
  },
  activeFilterLabel: {
    fontSize: 13,
    lineHeight: 18,
    color: theme.accent,
  },
  list: {
    flex: 1,
    backgroundColor: theme.background,
  },
  listContent: {
    paddingTop: 8,
    paddingBottom: 24,
    paddingHorizontal: 2,
    flexGrow: 1,
    backgroundColor: theme.background,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 80,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: theme.textSecondary,
    marginTop: 16,
  },
  emptySubtitle: {
    fontSize: 14,
    color: theme.textMuted,
    marginTop: 8,
    textAlign: 'center',
    maxWidth: 280,
  },
  footer: {
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreButton: {
    minWidth: 200,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  loadMoreButtonDisabled: {
    opacity: 0.75,
  },
  loadMoreButtonPressed: {
    opacity: 0.88,
  },
  loadMoreButtonText: {
    fontSize: 17,
    color: theme.accent,
  },
  });
}
