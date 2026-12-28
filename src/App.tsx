'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Clapperboard, Film, Globe2, MessageCircle, Network, Radio, ScrollText, Settings, Users } from 'lucide-react';
import {
  createChannelKeyPair,
  createSenderKey,
  decodeChannelInvite,
  decodeContactCard,
  decodeGroupInvite,
  decodeWirePacket,
  deriveFingerprint,
  deriveMailboxTag,
  encodeChannelInvite,
  encodeContactCard,
  encodeGroupInvite,
  generateIdentity,
  identityToCard,
  initDoubleRatchet,
  sealDirectMessage,
  sealGroupMessage,
  sealLocalNoteProof,
  signChannelPost,
  unsealDirectMessage,
  unsealGroupMessage,
  verifyChannelPost,
} from './core/crypto';
import { bytesToHex, makeHandle, pickAvatarColor, randomBytes, toFaDigits } from './core/encoding';
import { EMPTY_CYRUS, readCyrusRecord, type CyrusRecord, type CyrusSettings } from './core/cyrus';
import {
  CyrusNet,
  cyrusTopics,
  isCyrusNetTopic,
  signModeration,
  type CyrusReport,
  type ModerationEvent,
  type ModerationKind,
} from './core/cyrusNet';
import { applyModeration, isOwner, ownerKeySet, OWNER_PUBKEYS } from './core/moderation';
import {
  cloudDrainInbox,
  cloudFetchAsset,
  cloudNotifyPush,
  cloudStoreEnvelope,
  cloudUploadAsset,
  cloudPublishReel,
  cloudPublishChannelMessage,
  cloudListChannelMessages,
  cloudListReels,
  resolveCloud,
} from './core/cloud';
import { claimNotificationEvent, requestNotificationPermission, setAppBadge, showSystemNotification } from './core/notifications';
import { useIncomingAlerts, type IncomingAlertBanner } from './core/useIncomingAlerts';
import { PasargadAgent } from './core/pasargadAgent';
import { LanMesh, signMeshReceipt, verifyMeshReceipt, type MeshSnapshot } from './core/lanMesh';
import { openAsset } from './core/largeMedia';
import { makeMeshItem, type MeshItem, MESH_LIFETIME, MeshStorage } from './core/meshStorage';
import { PublicMqttRelay, type RelayConnectionSnapshot } from './core/mqttRelay';
import { buildInitialState, isProtectedChat, PROTECTED_CHAT_IDS, upgradeStateIfNeeded } from './core/seed';
import { buildContactInvite } from './core/contactInvite';
import { exportEncryptedContactsBackup, importEncryptedContactsBackup } from './core/contactBackup';
import {
  buildCompactWebLink,
  buildShortWebLink,
  clearInviteFromLocation,
  extractInviteToken,
  makeShortCode,
  readInviteFromLocation,
  readShortLinkLocal,
  saveShortLinkLocal,
  sealShortLinkPayload,
  SHORT_QUERY_PREFIX,
  SHORT_TOPIC_PREFIX,
  shortCodeTopicTag,
  unsealShortLinkPayload,
} from './core/shortLinks';
import {
  depositToBlindRelay,
  PluggableTransportBus,
  pullFromBlindRelay,
  readBlindRelayPool,
} from './core/transport';
import type {
  AppSettings,
  ChannelInvitePayload,
  ChannelSettings,
  Chat,
  ChatMessage,
  Contact,
  ContactCard,
  GerehAppState,
  GroupInvitePayload,
  LocalIdentity,
  MediaAttachment,
  MessageReplyRef,
  NearbyPeerAnnouncement,
  TransportMode,
} from './core/types';
import {
  enableIsolatedDeviceTab,
  exportEncryptedBackup,
  importEncryptedBackup,
  inspectVaultStatus,
  isIsolatedDeviceTab,
  loadVault,
  readMediaSpace,
  saveVault,
  wipeVaultCompletely,
} from './core/vault';
import { clearVaultMedia, hasVaultReferences, hydrateVaultState } from './core/vaultMedia';
import { AddContactModal } from './components/AddContactModal';
import { ChatInfoDrawer } from './components/ChatInfoDrawer';
import { ChatWindow } from './components/ChatWindow';
import { ContactsModal } from './components/ContactsModal';
import { CreateGroupChannelModal } from './components/CreateGroupChannelModal';
import { IdentityModal } from './components/IdentityModal';
import { ImageLightbox } from './components/ImageLightbox';
import { LockScreen } from './components/LockScreen';
import { NavDrawer } from './components/NavDrawer';
import { Onboarding } from './components/PasargadWelcome';
import { SecondDeviceModal } from './components/SecondDeviceModal';
import { SettingsModal } from './components/SettingsModal';
import { ShareInviteModal } from './components/ShareInviteModal';
import { Sidebar } from './components/Sidebar';
import { BrandLogo, brandAsset, PASARGAD_WALLPAPER } from './components/Brand';
import { MeshPanel } from './components/MeshPanel';
import { CyrusHome } from './components/CyrusHome';
import { CreatorStudioPanel } from './components/CreatorStudioPanel';
import { UpdateNotice, type AppUpdateInfo } from './components/UpdateNotice';
import { ConnectPanel } from './components/ConnectPanel';
import { TelegramRoutesPanel } from './components/TelegramRoutesPanel';
import { HelpContactModal } from './components/HelpContactModal';
import { OwnerRecoveryDialog } from './components/OwnerRecoveryDialog';
import { avatarToDataUrl, connectAddChannel, connectListSnapshot, connectRefreshChannel, detectConnectWorkerVersion, resolveChannelAvatars, type ConnectChannel, type ConnectPostsByChannel } from './core/connect';
import {
  channelsFromState,
  connectChatId,
  mergeConnectPosts,
  mergeConnectSnapshot,
  readConnectSnapshot,
  writeConnectSnapshot,
} from './core/connectChat';
import {
  fetchChannelSubscribers,
  signChannelSubscription,
  submitChannelSubscriptionRemote,
  verifyChannelSubscription,
  type SignedChannelSubscription,
} from './core/usernameRegistry';
import { fetchBotUpdates, rememberBotChat, resolveBotConfig, sendBotMessage, type BotPlatform } from './core/bots';
import { downloadBotMedia, outgoingKind, sendBotFile, type OutgoingBotFile } from './core/botMedia';
import { AI_CHAT_ID, aiMessage, appendChatMessage, askAi, buildAiMessages, buildAutoReply, ensureAiChat } from './core/ai';
import { blobToBase64, enableNativeDownloads, isNativeApp, nativeBridge, onNative } from './core/native';
import { dismissRelease, findNewRelease } from './core/updateCheck';
import { closeTopLayer, useBackLayer } from './core/backStack';
import { KEEP_MESSAGES, orphanedAssetIds, trimMessages } from './core/retention';
import { capBySize, shrinkImageDataUrl } from './core/storage';
import { parseReaction, reactionMsgId, setReaction } from './core/reactions';
import { configureDownloads } from './core/downloads';
import {
  appendBotMessages,
  appendBotOutgoing,
  BOT_PLATFORMS,
  botChatId,
  botIncomingMessage,
  botOutgoingMessage,
  botReplyMessage,
  ensureBotChats,
  markBotChatRead,
  readBotOffsets,
  writeBotOffsets,
} from './core/botChat';
import { SecurityTestsModal } from './components/SecurityTestsModal';
import { RouteLogModal } from './components/RouteLogModal';
import { MeshDiagnosticsSheet } from './components/MeshDiagnosticsSheet';
import { BluetoothMeshClient, type BluetoothMeshSnapshot } from './core/bluetoothMesh';
import { createSignedDtnBundle } from './core/dtnBundle';
import { HybridTransportCoordinator } from './core/hybridTransport';
import { LocalMeshRelayClient, type LocalRelaySnapshot } from './core/localMeshRelay';
import { MESH_DEFAULT_HOP_LIMIT } from './core/meshRouter';
import { NostrRelayPool, verifyNostrEvent, type NostrPoolSnapshot } from './core/nostrRelay';
import { PersistentDtnManager } from './core/persistentDtn';
import { mapTransportToRoute, recordRouteLog, ROUTE_LABELS } from './core/routeLog';
import { utf8ToBytes, bytesToUtf8 } from './core/encoding';

const RELAY_PREFIX = 'gereh/v2';
// Contact backup merge uses contactsById.set and phoneBookById.set for restored entries.
const APP_RELEASE_NUMBER = Number(process.env.NEXT_PUBLIC_RELEASE_NUMBER || 0);
const EMPTY_MESH: MeshSnapshot = { peers: [], pending: 0, sent: 0, received: 0 };
const CYRUS_FEED_KEY = 'pasargad_cyrus_feed_v1';
const CYRUS_REPORTS_KEY = 'pasargad_cyrus_reports_v1';
let autoGuestBooted = false;

function mergeCyrusRecords(prev: CyrusRecord[], incoming: CyrusRecord[], limit = 900) {
  if (!incoming.length) return prev;
  const seen = new Set(prev.map((r) => r.meshId));
  const fresh = incoming.filter((r) => !seen.has(r.meshId));
  return fresh.length ? [...fresh, ...prev].slice(0, limit) : prev;
}

function loadCachedRecords(): CyrusRecord[] {
  try {
    const raw = localStorage.getItem(CYRUS_FEED_KEY);
    const list = raw ? JSON.parse(raw) as CyrusRecord[] : [];
    const now = Date.now();
    return list.filter((r) => r && r.issuer && r.event && typeof r.meshId === 'string'
      && (r.event.type === 'remove' || r.event.type === 'profile' || ('expiresAt' in r.event && r.event.expiresAt > now)));
  } catch {
    return [];
  }
}

function loadCachedReports(): CyrusReport[] {
  try {
    const raw = localStorage.getItem(CYRUS_REPORTS_KEY);
    const list = raw ? JSON.parse(raw) as CyrusReport[] : [];
    return list.filter((r) => r && r.kind === 'report' && typeof r.sig === 'string');
  } catch {
    return [];
  }
}

const EMPTY_RELAY: RelayConnectionSnapshot = {
  connected: false,
  connecting: false,
  brokerUrl: '',
  connectedBrokers: [],
  brokersTried: 0,
  publishedCount: 0,
  receivedCount: 0,
  topics: [],
};

function detectIsolated(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get('device') === '2' || params.get('isolated') === '1') {
    enableIsolatedDeviceTab();
    return true;
  }
  return isIsolatedDeviceTab();
}

function buildOwnedShortLinks(state: GerehAppState): Array<{ code: string; payload: string }> {
  if (!state.identity) return [];
  const entries: Array<{ code: string; payload: string }> = [];
  const myCard = encodeContactCard(identityToCard(state.identity));
  entries.push({ code: makeShortCode('u', state.identity.ed25519Public), payload: myCard });

  for (const chat of state.chats) {
    if (chat.kind === 'channel' && chat.channelId && chat.channelPubKey) {
      const payload = encodeChannelInvite({
        v: 1,
        kind: 'channel-invite',
        channelId: chat.channelId,
        title: chat.title,
        avatarColor: chat.avatarColor,
        avatarUrl: chat.avatarUrl,
        channelPubKey: chat.channelPubKey,
        channelHandle: chat.channelHandle,
        estimatedSubscribers: chat.estimatedSubscribers || 1,
        channelRole: chat.channelRole,
        allowMemberPosts: chat.channelSettings?.onlyAdminsPost === false,
      });
      entries.push({ code: makeShortCode('c', chat.channelPubKey), payload });
    } else if (chat.kind === 'group' && chat.senderKey) {
      const payload = encodeGroupInvite({
        v: 1,
        kind: 'group-invite',
        groupId: chat.id,
        title: chat.title,
        avatarColor: chat.avatarColor,
        avatarUrl: chat.avatarUrl,
        senderKey: chat.senderKey,
        members: [],
        inviteApproval: chat.inviteApproval,
      });
      entries.push({ code: makeShortCode('g', `${chat.id}:${chat.senderKey.keyId}`), payload });
    }
  }
  return entries;
}

function relayTopics(state: GerehAppState, cyrusExtra: string[] = []): string[] {
  if (!state.identity) return [];
  const topics = [
    `${RELAY_PREFIX}/dm/${state.identity.mailboxTag}`,
    `${RELAY_PREFIX}/ack/${state.identity.mailboxTag}`,
    cyrusTopics.feed(),
    cyrusTopics.followAll(),
    cyrusTopics.bans(),
    cyrusTopics.takedowns(),
    'gereh/v2/chsub/+/+',
    ...cyrusExtra,
  ];
  for (const chat of state.chats) {
    if (chat.kind === 'group') {
      topics.push(`${RELAY_PREFIX}/g/${deriveMailboxTag(`group:${chat.id}`)}`);
    }
    if (chat.kind === 'channel' && chat.channelId) {
      topics.push(`${RELAY_PREFIX}/ch/${deriveMailboxTag(`channel:${chat.channelId}`)}`);
    }
  }
  // Listen for live short-link lookup queries for our own cards/channels/groups
  for (const item of buildOwnedShortLinks(state)) {
    topics.push(`${SHORT_QUERY_PREFIX}${shortCodeTopicTag(item.code)}`);
  }
  if (state.settings?.nearbyDiscovery && state.settings?.nearbyRoomCode) {
    topics.push(`${RELAY_PREFIX}/nearby/${state.settings.nearbyRoomCode}`);
  }
  return [...new Set(topics)];
}

function buildChatInvite(chat: Chat): { code: string; payload: string; linkUrl: string } | null {
  if (chat.kind === 'group' && chat.senderKey) {
    const payload = encodeGroupInvite({
      v: 1,
      kind: 'group-invite',
      groupId: chat.id,
      title: chat.title,
      avatarColor: chat.avatarColor,
      avatarUrl: chat.avatarUrl,
      senderKey: chat.senderKey,
      members: [],
      inviteApproval: chat.inviteApproval,
    });
    const code = makeShortCode('g', `${chat.id}:${chat.senderKey.keyId}`);
    const hasShareableAvatar = typeof chat.avatarUrl === 'string' && chat.avatarUrl.startsWith('data:image/') && chat.avatarUrl.length <= 180_000;
    return { code, payload, linkUrl: hasShareableAvatar ? buildShortWebLink(code) : buildCompactWebLink(payload) };
  }
  if (chat.kind === 'channel' && chat.channelId && chat.channelPubKey) {
    const payload = encodeChannelInvite({
      v: 1,
      kind: 'channel-invite',
      channelId: chat.channelId,
      title: chat.title,
      avatarColor: chat.avatarColor,
      avatarUrl: chat.avatarUrl,
      channelPubKey: chat.channelPubKey,
      channelHandle: chat.channelHandle,
      estimatedSubscribers: chat.estimatedSubscribers || 1,
      channelRole: chat.channelRole,
      allowMemberPosts: chat.channelSettings?.onlyAdminsPost === false,
    });
    const code = makeShortCode('c', chat.channelPubKey);
    const hasShareableAvatar = typeof chat.avatarUrl === 'string' && chat.avatarUrl.startsWith('data:image/') && chat.avatarUrl.length <= 180_000;
    return { code, payload, linkUrl: hasShareableAvatar ? buildShortWebLink(code) : buildCompactWebLink(payload) };
  }
  return null;
}

export function App() {
  const [isolatedMode, setIsolatedMode] = useState<boolean>(() => detectIsolated());
  const [locked, setLocked] = useState<boolean>(() => inspectVaultStatus().locked);
  const [state, setState] = useState<GerehAppState | null>(() => {
    const status = inspectVaultStatus();
    if (status.locked) return null;
    if (!status.exists) {
      if (isIsolatedDeviceTab()) {
        autoGuestBooted = true;
        const n = String(Math.floor(1000 + Math.random() * 9000));
        return buildInitialState(generateIdentity(`مهمان ${n}`), { isGuest: true });
      }
      return null;
    }
    const loaded = loadVault();
    return loaded ? upgradeStateIfNeeded(loaded) : null;
  });

  const stateRef = useRef<GerehAppState | null>(state);
  stateRef.current = state;
  const passcodeRef = useRef<string | undefined>(undefined);
  const relayRef = useRef<PublicMqttRelay | null>(null);
  const netRef = useRef<CyrusNet | null>(null);
  const busRef = useRef<PluggableTransportBus | null>(null);
  const meshRef = useRef<LanMesh | null>(null);
  const nostrRef = useRef<NostrRelayPool | null>(null);
  const localRelayRef = useRef<LocalMeshRelayClient | null>(null);
  const bleRef = useRef<BluetoothMeshClient | null>(null);
  const dtnManagerRef = useRef<PersistentDtnManager | null>(null);
  if (!dtnManagerRef.current) dtnManagerRef.current = new PersistentDtnManager();
  const hybridRef = useRef<HybridTransportCoordinator | null>(null);
  if (!hybridRef.current) hybridRef.current = new HybridTransportCoordinator();
  const ingestRef = useRef<(wire: string, transport: TransportMode) => { ok: boolean; detail?: string; chatId?: string }>(() => ({ ok: false }));
  const dismissedDupRef = useRef(false);
  const outboxRef = useRef<Record<string, number>>({});
  const inviteConsumedRef = useRef(false);
  const shortWaitersRef = useRef<Map<string, Array<(wire: string) => void>>>(new Map());
  const seenIdsRef = useRef<Set<string>>(new Set(state?.seenEnvelopeIds || []));
  const envSenderMailboxRef = useRef<Map<string, string>>(new Map());
  const agentRef = useRef<PasargadAgent | null>(null);
  const connectCacheAppliedRef = useRef(false);

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  const appHiddenRef = useRef(false);
  const botPollRef = useRef<() => void>(() => {});
  const selectChatRef = useRef<(chatId: string) => void>(() => {});
  const downloadLargeRef = useRef<(media: MediaAttachment) => void>(() => {});
  const [aiBusy, setAiBusy] = useState(false);
  activeChatIdRef.current = activeChatId;
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [section, setSection] = useState<'chats' | 'cyrus' | 'connect' | 'routes' | 'studio'>(() => window.location.hash.startsWith('#studio') ? 'studio' : window.location.hash.startsWith('#routes') || window.location.hash.startsWith('#shield') ? 'routes' : window.location.hash.startsWith('#connect') ? 'connect' : window.location.hash.startsWith('#cyrus') ? 'cyrus' : 'chats');
  const [cyrusTarget, setCyrusTarget] = useState(() => window.location.hash.match(/^#cyrus\/([a-f0-9]{24})$/)?.[1]);
  const [mesh, setMesh] = useState<LanMesh | null>(null);
  const [meshStatus, setMeshStatus] = useState<MeshSnapshot>(EMPTY_MESH);
  const [meshOpen, setMeshOpen] = useState(() => window.location.hash.startsWith('#mesh='));
  const [meshCode, setMeshCode] = useState(() => window.location.hash.startsWith('#mesh=') ? window.location.hash.slice(6) : '');
  const [securityOpen, setSecurityOpen] = useState(false);
  const [routeLogOpen, setRouteLogOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [alertBanner, setAlertBanner] = useState<IncomingAlertBanner | null>(null);
  const [bluetoothStatus, setBluetoothStatus] = useState<BluetoothMeshSnapshot | null>(null);
  const [meshHopLimit, setMeshHopLimit] = useState(MESH_DEFAULT_HOP_LIMIT);
  const [localRelayStatus, setLocalRelayStatus] = useState<LocalRelaySnapshot | null>(null);
  const [nostrStatus, setNostrStatus] = useState<NostrPoolSnapshot | null>(null);
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  const [cyrusRecords, setCyrusRecords] = useState<CyrusRecord[]>(() => loadCachedRecords());
  const [cyrusReports, setCyrusReports] = useState<CyrusReport[]>(() => loadCachedReports());
  const cyrusRecordsRef = useRef(cyrusRecords);
  cyrusRecordsRef.current = cyrusRecords;
  const [assetVersion, setAssetVersion] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [addContactTab, setAddContactTab] = useState<'code' | 'nearby' | 'phone'>('code');
  const [createMode, setCreateMode] = useState<'group' | 'channel' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpContact, setHelpContact] = useState<'help' | 'contact' | null>(null);
  const [ownerRecoveryOpen, setOwnerRecoveryOpen] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [shareInviteChatId, setShareInviteChatId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ media: MediaAttachment; caption: string } | null>(null);
  const [nearby, setNearby] = useState<NearbyPeerAnnouncement[]>([]);
  const [relayPool, setRelayPool] = useState(() => readBlindRelayPool());
  const [relayStatus, setRelayStatus] = useState<RelayConnectionSnapshot>(EMPTY_RELAY);
  const [dupDetected, setDupDetected] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [pendingInvite, setPendingInvite] = useState<string | null>(() => readInviteFromLocation());
  const toastTimer = useRef<number | null>(null);

  // One shared UI snapshot is used by the Android/browser back handler. Keeping
  // it in a ref avoids stale state when several overlays are opened in a row.
  const navigationRef = useRef({
    section,
    mobileShowChat,
    lightbox,
    infoOpen,
    settingsOpen,
    contactsOpen,
    addContactOpen,
    identityOpen,
    createMode,
    helpContact,
    drawerOpen,
    meshOpen,
    dupDetected,
    shareInviteChatId,
  });
  navigationRef.current = {
    section,
    mobileShowChat,
    lightbox,
    infoOpen,
    settingsOpen,
    contactsOpen,
    addContactOpen,
    identityOpen,
    createMode,
    helpContact,
    drawerOpen,
    meshOpen,
    dupDetected,
    shareInviteChatId,
  };

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }, []);

  // APK only: show the dialog when a release newer than this build is published.
  useEffect(() => {
    let cancelled = false;
    void findNewRelease(APP_RELEASE_NUMBER).then((info) => { if (!cancelled && info) setAppUpdate(info); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const closeUpdate = () => {
    if (appUpdate) dismissRelease(appUpdate.tag);
    setAppUpdate(null);
  };
  useBackLayer(Boolean(appUpdate), closeUpdate);

  // Publish a short-link record locally and as a retained MQTT message
  const publishShortLink = useCallback((code: string, payload: string) => {
    saveShortLinkLocal(code, payload);
    const tag = shortCodeTopicTag(code);
    const wire = sealShortLinkPayload(code, payload);
    relayRef.current?.publish(`${SHORT_TOPIC_PREFIX}${tag}`, wire, true);
  }, []);

  // Resolve an 8-10 char short invite code (localStorage -> MQTT retained + live query)
  const resolveShortCode = useCallback(async (code: string): Promise<string | null> => {
    const local = readShortLinkLocal(code);
    if (local) return local;

    const tag = shortCodeTopicTag(code);
    const topic = `${SHORT_TOPIC_PREFIX}${tag}`;
    const queryTopic = `${SHORT_QUERY_PREFIX}${tag}`;

    return await new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (value: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.clearInterval(poll);
        const list = shortWaitersRef.current.get(tag) || [];
        shortWaitersRef.current.set(
          tag,
          list.filter((fn) => fn !== onWire)
        );
        relayRef.current?.removeSubscription(topic);
        resolve(value);
      };

      const onWire = (wire: string) => {
        const payload = unsealShortLinkPayload(code, wire);
        if (payload) {
          saveShortLinkLocal(code, payload);
          finish(payload);
        }
      };

      const list = shortWaitersRef.current.get(tag) || [];
      shortWaitersRef.current.set(tag, [...list, onWire]);

      const request = () => {
        relayRef.current?.addSubscription(topic);
        relayRef.current?.publish(queryTopic, '1');
      };
      request();
      const poll = window.setInterval(request, 1200);
      const timer = window.setTimeout(() => finish(null), 9000);
    });
  }, []);

  // Select initial chat on desktop
  const hasState = Boolean(state);
  const firstChatId = state?.chats[0]?.id;
  const chatsCount = state?.chats.length || 0;
  useEffect(() => {
    const cur = stateRef.current;
    if (cur && (!activeChatId || !cur.chats.some((c) => c.id === activeChatId)) && cur.chats.length) {
      setActiveChatId(cur.chats[0].id);
    }
  }, [hasState, firstChatId, chatsCount, activeChatId]);

  // Apply theme & wallpaper
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state?.theme || 'light');
    document.documentElement.setAttribute('data-wallpaper', state?.settings?.wallpaper || 'pasargad');
    document.documentElement.style.setProperty('--pas-wallpaper', `url("${brandAsset(state?.settings.artwork?.wallpaper, PASARGAD_WALLPAPER)}")`);
  }, [state?.theme, state?.settings]);

  useEffect(() => {
    const changed = () => setBrowserOnline(navigator.onLine);
    window.addEventListener('online', changed);
    window.addEventListener('offline', changed);
    return () => { window.removeEventListener('online', changed); window.removeEventListener('offline', changed); };
  }, []);

  // Restore media that was moved out of the vault into IndexedDB after a reload.
  useEffect(() => {
    if (!state || !hasVaultReferences(state)) return;
    let cancelled = false;
    void hydrateVaultState(state).then((restored) => {
      if (cancelled || restored === state || stateRef.current !== state) return;
      stateRef.current = restored;
      setState(restored);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [state]);

  // Persist encrypted vault. Debounced: re-encrypting the whole state on every
  // small update made sending and typing feel slow.
  useEffect(() => {
    if (!state?.identity || locked) return;
    const timer = window.setTimeout(() => {
      try {
        saveVault(state, passcodeRef.current);
      } catch {
        notify('فضای ذخیره محلی پر شده است.');
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [state, locked, notify]);

  // Flush the latest state when the page is hidden or closed.
  useEffect(() => {
    const flush = () => {
      const cur = stateRef.current;
      if (cur?.identity && !locked) {
        try { saveVault(cur, passcodeRef.current); } catch { /* best effort */ }
      }
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [locked]);

  // Hydrate persistent IndexedDB DTN bundles / outbox / resumable transfer checkpoints
  useEffect(() => {
    void dtnManagerRef.current?.hydrate();
  }, []);

  // Hidden Mesh Diagnostics gesture: swipe up from bottom edge (last 48px) OR press Alt+M
  useEffect(() => {
    let startY: number | null = null;
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      startY = window.innerHeight - y <= 48 ? y : null;
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (startY === null || e.changedTouches.length !== 1) return;
      const endY = e.changedTouches[0].clientY;
      if (startY - endY >= 72) {
        setDiagOpen(true);
      }
      startY = null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        setDiagOpen((prev) => !prev);
      }
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Android/browser back always closes the topmost UI layer first. The current
  // history entry is turned into a root sentinel and a fresh active entry is
  // pushed, so even the root screen can never navigate back out of the app.
  const handleBack = useCallback((): boolean => {
    const current = navigationRef.current;
    let nextSection = current.section;
    let handled = true;

    if (closeTopLayer()) {
      // Closed an inner layer (menu, search, reel viewer…).
    } else if (current.lightbox) {
      setLightbox(null);
    } else if (current.meshOpen) {
      setMeshOpen(false);
    } else if (current.settingsOpen) {
      setSettingsOpen(false);
    } else if (current.infoOpen) {
      setInfoOpen(false);
    } else if (current.contactsOpen) {
      setContactsOpen(false);
    } else if (current.addContactOpen) {
      setAddContactOpen(false);
    } else if (current.identityOpen) {
      setIdentityOpen(false);
    } else if (current.createMode) {
      setCreateMode(null);
    } else if (current.helpContact) {
      setHelpContact(null);
    } else if (current.drawerOpen) {
      setDrawerOpen(false);
    } else if (current.dupDetected) {
      dismissedDupRef.current = true;
      setDupDetected(false);
    } else if (current.shareInviteChatId) {
      setShareInviteChatId(null);
    } else if (current.section !== 'chats') {
      setSection('chats');
      setCyrusTarget(undefined);
      setMobileShowChat(false);
      nextSection = 'chats';
    } else if (current.mobileShowChat) {
      setMobileShowChat(false);
      setInfoOpen(false);
    } else {
      handled = false;
    }

    // Keep the URL and the React section in sync after every Back action.
    const url = new URL(window.location.href);
    url.hash = nextSection === 'chats' ? '' : `#${nextSection}`;
    window.history.replaceState({ pasargadGuard: true }, '', url);
    window.history.pushState({ pasargadGuard: false }, '', url);
    return handled;
  }, []);

  useEffect(() => {
    // Establish a back sentinel on first mount, including when the app was
    // opened from another page or restored by Android.
    window.history.replaceState({ pasargadGuard: true }, '');
    window.history.pushState({ pasargadGuard: false }, '');
    const onPop = () => handleBack();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [handleBack]);

  // Guest second device opens Nearby automatically
  useEffect(() => {
    if (isolatedMode && autoGuestBooted) {
      setAddContactTab('nearby');
      setAddContactOpen(true);
    }
  }, [isolatedMode]);

  // Open invite modal when URL contains #j=... or #u~... or ?invite=...
  useEffect(() => {
    if (state?.identity && pendingInvite && !inviteConsumedRef.current) {
      inviteConsumedRef.current = true;
      setAddContactTab('code');
      setAddContactOpen(true);
    }
  }, [state?.identity, pendingInvite]);

  // Store channel pictures inside the vault, so they survive restarts and offline use.
  const hydrateAvatars = useCallback(async (channels: ConnectChannel[]) => {
    for (const channel of channels) {
      if (!channel.avatarUrl && !channel.fallbackAvatarUrl) continue;
      const id = connectChatId(channel.id);
      const chat = stateRef.current?.chats.find((c) => c.id === id);
      if (!chat || chat.avatarUrl?.startsWith('data:')) continue;
      const dataUrl = await avatarToDataUrl(channel.avatarUrl || '', channel.fallbackAvatarUrl);
      const cur = stateRef.current;
      if (!dataUrl || !cur) continue;
      const existing = cur.chats.find((c) => c.id === id);
      if (!existing || existing.avatarUrl === dataUrl) continue;
      const next = { ...cur, chats: cur.chats.map((c) => (c.id === id ? { ...c, avatarUrl: dataUrl } : c)) };
      stateRef.current = next;
      setState(next);
    }
  }, []);

  const applyConnectSnapshot = useCallback((channels: ConnectChannel[], posts: ConnectPostsByChannel, extraAllowed?: string[]) => {
    const current = stateRef.current;
    if (!current) return;
    writeConnectSnapshot(channels, posts);
    const baseAllowed = Array.isArray(current.settings?.subscribedConnectChannels)
      ? current.settings.subscribedConnectChannels
      : current.chats.map((c) => c.connectChannelId).filter((id): id is string => Boolean(id));
    const allowedSet = new Set([...baseAllowed, ...(extraAllowed || [])]);
    const next = mergeConnectSnapshot(current, channels, posts, allowedSet);
    if (next !== current) {
      stateRef.current = next;
      setState(next);
    }
    void hydrateAvatars(channels.filter((ch) => allowedSet.has(ch.id)));
  }, [hydrateAvatars]);

  // Imported Telegram channels live in the same chats/messages store as every
  // other chat. This also makes their posts available from the normal ChatWindow.
  useEffect(() => {
    const current = stateRef.current;
    if (!current?.identity || locked) return;

    if (!connectCacheAppliedRef.current) {
      connectCacheAppliedRef.current = true;
      const cached = readConnectSnapshot();
      if (cached) {
        const next = mergeConnectSnapshot(current, cached.channels, cached.posts);
        if (next !== current) {
          stateRef.current = next;
          setState(next);
        }
      }
    }

    if (!browserOnline || !navigator.onLine) return;
    const { url } = resolveCloud(current.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) return;
    let cancelled = false;
    void connectListSnapshot(url)
      .then((snapshot) => {
        if (!cancelled) applyConnectSnapshot(snapshot.channels, snapshot.posts);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [applyConnectSnapshot, browserOnline, locked, state?.identity?.id, state?.settings?.cloudUrl]);

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash.startsWith('#studio')) {
        setSection('studio');
        return;
      }
      if (window.location.hash.startsWith('#routes') || window.location.hash.startsWith('#shield')) {
        setSection('routes');
        return;
      }
      if (window.location.hash.startsWith('#connect')) {
        setSection('connect');
        return;
      }
      if (window.location.hash.startsWith('#cyrus')) {
        setCyrusTarget(window.location.hash.match(/^#cyrus\/([a-f0-9]{24})$/)?.[1]);
        setSection('cyrus');
        return;
      }
      if (window.location.hash.startsWith('#mesh=')) {
        setMeshCode(window.location.hash.slice(6));
        setMeshOpen(true);
        return;
      }
      const token = readInviteFromLocation();
      if (token) {
        inviteConsumedRef.current = false;
        setPendingInvite(token);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Auto-lock timer
  useEffect(() => {
    const minutes = state?.settings?.autoLockMinutes || 0;
    if (!state?.passcodeEnabled || minutes <= 0) return;
    let timer = window.setTimeout(() => setLocked(true), minutes * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setLocked(true), minutes * 60_000);
    };
    window.addEventListener('pointerdown', reset);
    window.addEventListener('keydown', reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [state?.passcodeEnabled, state?.settings?.autoLockMinutes]);

  const markDelivered = useCallback((envelopeId: string, verifiedMesh = false) => {
    setState((prev) => {
      if (!prev) return prev;
      let changed = false;
      const messages: Record<string, ChatMessage[]> = {};
      for (const [id, list] of Object.entries(prev.messages)) {
        messages[id] = list.map((m) => {
          if (m.outgoing && m.proof?.envelopeId === envelopeId && m.status !== 'delivered' && (verifiedMesh || !m.media?.transfer)) {
            changed = true;
            return { ...m, status: 'delivered' };
          }
          return m;
        });
      }
      return changed ? { ...prev, messages } : prev;
    });
  }, []);

  const acknowledgeMesh = useCallback(async (identity: LocalIdentity, envelopeId: string, target: string, assetId?: string) => {
    const currentMesh = meshRef.current;
    if (!currentMesh || (assetId && !await currentMesh.storage.get(assetId))) return;
    if (assetId) await currentMesh.storage.pin(assetId);
    const receipt = signMeshReceipt(identity, envelopeId, target);
    await currentMesh.publish(await makeMeshItem('receipt', new Blob([JSON.stringify(receipt)])));
  }, []);

  const ingest = useCallback(
    (wire: string, transport: TransportMode) => {
      const current = stateRef.current;
      if (!current?.identity) return { ok: false, detail: 'هویت آماده نیست.' };
      const env = decodeWirePacket(wire);
      if (!env) return { ok: false, detail: 'قالب بسته معتبر نیست.' };

      // Synchronous dedup prevents duplicates & ratchet races when the same packet
      // arrives simultaneously from EMQX, HiveMQ, BroadcastChannel, and localStorage.
      if (seenIdsRef.current.has(env.id) || current.seenEnvelopeIds.includes(env.id) || !hybridRef.current?.claimIncomingEnvelope(env.id)) {
        if (env.t === 'dm' && transport === 'relay') {
          const senderMb = envSenderMailboxRef.current.get(env.id);
          if (senderMb) {
            relayRef.current?.publish(`${RELAY_PREFIX}/ack/${senderMb}`, env.id);
          }
        }
        return { ok: false, detail: 'تکراری' };
      }

      if (env.t === 'dm') {
        if (env.mb !== current.identity.mailboxTag) return { ok: false, detail: 'صندوق دیگری' };
        const res = unsealDirectMessage({
          recipient: current.identity,
          wireOrEnvelope: wire,
          contacts: current.contacts,
          seenEnvelopeIds: seenIdsRef.current,
          transport,
          allowUnknownSender: current.settings.acceptNewChats !== false,
        });
        if (!res.ok) {
          recordRouteLog({
            direction: 'receive',
            route: mapTransportToRoute(transport),
            outcome: 'rejected',
            envelopeId: env.id,
            payloadKind: 'text',
            sizeBytes: wire.length,
            cipher: 'Double Ratchet',
            detail: `رد بسته: ${res.code}`,
          });
          return { ok: false, detail: res.code };
        }
        const data = res.data;
        recordRouteLog({
          direction: 'receive',
          route: mapTransportToRoute(transport),
          outcome: 'delivered',
          envelopeId: data.envelopeId,
          chatTitle: data.contact.displayName,
          payloadKind: data.media?.kind || 'text',
          sizeBytes: wire.length,
          cipher: 'Double Ratchet',
        });
        seenIdsRef.current.add(data.envelopeId);
        envSenderMailboxRef.current.set(data.envelopeId, data.contact.mailboxTag);
        if ((current.blocked || []).includes(data.contact.ed25519Public)) {
          // Blocked sender: acknowledge silently so they stop retrying, never store the message.
          relayRef.current?.publish(`${RELAY_PREFIX}/ack/${data.contact.mailboxTag}`, data.envelopeId);
          return { ok: false, detail: 'فرستنده مسدود شده است.' };
        }

        const chatId = `dm-${data.contact.id}`;
        const reaction = parseReaction(data.msgId, data.text);
        const viewing = activeChatIdRef.current === chatId;
        const message: ChatMessage = {
          id: data.msgId,
          chatId,
          senderId: data.contact.id,
          senderName: data.contact.displayName,
          senderColor: data.contact.avatarColor,
          outgoing: false,
          text: data.text,
          media: data.media,
          replyTo: data.replyTo,
          timestamp: data.timestamp,
          status: 'delivered',
          transport,
          proof: data.proof,
        };

        const existsInContacts = current.contacts.some((c) => c.id === data.contact.id);
        const updatedContacts = existsInContacts
          ? current.contacts.map((c) =>
              c.id === data.contact.id
                ? {
                    ...c,
                    ratchet: data.nextRatchet,
                    lastSeenAt: Date.now(),
                    isNearbyOnline: transport === 'nearby' ? true : c.isNearbyOnline,
                  }
                : c
            )
          : [
              {
                ...data.contact,
                ratchet: data.nextRatchet,
                lastSeenAt: Date.now(),
                isNearbyOnline: transport === 'nearby',
              },
              ...current.contacts,
            ];
        const updatedChats = current.chats.some((c) => c.id === chatId)
          ? current.chats.map((c) =>
              c.id === chatId
                ? { ...c, lastMessageAt: Math.max(c.lastMessageAt, data.timestamp), unreadCount: viewing ? 0 : c.unreadCount + 1 }
                : c
            )
          : [
              {
                id: chatId,
                kind: 'direct' as const,
                title: data.contact.displayName,
                subtitle: data.contact.handle,
                avatarColor: data.contact.avatarColor,
                avatarUrl: data.contact.avatarUrl,
                contactId: data.contact.id,
                unreadCount: viewing ? 0 : 1,
                lastMessageAt: data.timestamp,
              },
              ...current.chats,
            ];
        const nextState: GerehAppState = {
          ...current,
          contacts: updatedContacts,
          chats: reaction ? current.chats : updatedChats,
          messages: { ...current.messages, [chatId]: reaction
            ? setReaction(current.messages[chatId] || [], reaction.targetId, reaction.emoji, data.contact.id, reaction.remove)
            : [...(current.messages[chatId] || []), message] },
          seenEnvelopeIds: [...current.seenEnvelopeIds.slice(-2000), data.envelopeId],
        };
        stateRef.current = nextState;
        setState(nextState);

        if (transport === 'mesh' || data.media?.transfer) {
          void acknowledgeMesh(current.identity, data.envelopeId, data.contact.mailboxTag, data.media?.transfer?.id).catch(() => {});
        }
        if (transport !== 'mesh' && !data.media?.transfer) {
          busRef.current?.sendAck(data.envelopeId);
          relayRef.current?.publish(`${RELAY_PREFIX}/ack/${data.contact.mailboxTag}`, data.envelopeId);
        }

        if (current.settings.notifications && !viewing && !reaction) {
          const preview = current.settings.notificationPreview
            ? `${data.contact.displayName}: ${data.text || 'رسانه جدید'}`
            : 'پیام جدید دریافت شد.';
          notify(preview);
        }
        return { ok: true, chatId };
      }

      if (env.t === 'group') {
        const chat = current.chats.find(
          (c) => c.kind === 'group' && deriveMailboxTag(`group:${c.id}`) === env.mb
        );
        if (!chat?.senderKey) return { ok: false, detail: 'گروه یافت نشد' };
        const res = unsealGroupMessage({
          groupId: chat.id,
          senderKey: chat.senderKey,
          wireOrEnvelope: wire,
          seenEnvelopeIds: new Set(current.seenEnvelopeIds),
          transport,
        });
        if (!res.ok) {
          recordRouteLog({
            direction: 'receive',
            route: mapTransportToRoute(transport),
            outcome: 'rejected',
            envelopeId: env.id,
            chatTitle: chat.title,
            payloadKind: 'text',
            sizeBytes: wire.length,
            detail: res.code,
          });
          return { ok: false, detail: res.code };
        }
        const d = res.data;
        seenIdsRef.current.add(d.envelopeId);
        const viewing = activeChatIdRef.current === chat.id;
        const groupReaction = parseReaction(d.msgId, d.text);
        if (groupReaction) {
          const reacted: GerehAppState = {
            ...current,
            chats: current.chats.map((c) => (c.id === chat.id ? { ...c, senderKey: d.nextSenderKey } : c)),
            messages: { ...current.messages, [chat.id]: setReaction(current.messages[chat.id] || [], groupReaction.targetId, groupReaction.emoji, d.senderId, groupReaction.remove) },
            seenEnvelopeIds: [...current.seenEnvelopeIds.slice(-2000), d.envelopeId],
          };
          stateRef.current = reacted;
          setState(reacted);
          if (transport !== 'mesh') busRef.current?.sendAck(d.envelopeId);
          return { ok: true, chatId: chat.id };
        }
        const nextState: GerehAppState = {
          ...current,
          chats: current.chats.map((c) =>
            c.id === chat.id
              ? {
                  ...c,
                  senderKey: d.nextSenderKey,
                  lastMessageAt: Math.max(c.lastMessageAt, d.timestamp),
                  unreadCount: viewing ? 0 : c.unreadCount + 1,
                }
              : c
          ),
          messages: {
            ...current.messages,
            [chat.id]: [
              ...(current.messages[chat.id] || []),
              {
                id: d.msgId,
                chatId: chat.id,
                senderId: d.senderId,
                senderName: d.senderName,
                senderColor: d.senderColor,
                outgoing: d.senderId === current.identity?.id,
                text: d.text,
                media: d.media,
                replyTo: d.replyTo,
                timestamp: d.timestamp,
                status: 'delivered',
                transport,
                proof: d.proof,
              },
            ],
          },
          seenEnvelopeIds: [...current.seenEnvelopeIds.slice(-2000), d.envelopeId],
        };
        stateRef.current = nextState;
        setState(nextState);
        if (d.media?.transfer && meshRef.current) void meshRef.current.storage.pin(d.media.transfer.id).catch(() => {});
        if (transport !== 'mesh') busRef.current?.sendAck(d.envelopeId);
        recordRouteLog({
          direction: 'receive',
          route: mapTransportToRoute(transport),
          outcome: 'delivered',
          envelopeId: d.envelopeId,
          chatTitle: chat.title,
          payloadKind: d.media?.kind === 'voice' ? 'voice' : d.media?.kind === 'image' ? 'image' : d.media ? 'file' : 'text',
          sizeBytes: wire.length,
          cipher: 'SenderKey AEAD',
          detail: `گروه · از ${d.senderName}`,
        });
        return { ok: true, chatId: chat.id };
      }

      if (env.t === 'channel') {
        const chat = current.chats.find(
          (c) => c.kind === 'channel' && c.channelId && deriveMailboxTag(`channel:${c.channelId}`) === env.mb
        );
        if (!chat?.channelPubKey) return { ok: false, detail: 'کانال یافت نشد' };
        const adminPubKeys = (chat.adminIds || [])
          .map((id) => current.contacts.find((c) => c.id === id)?.ed25519Public)
          .filter((k): k is string => Boolean(k));
        const isOfficialAnnouncements = chat.channelRole === 'announcement' && (chat.channelHandle === 'pasargad_official' || chat.title === 'کانال رسمی پاسارگاد');
        const allowAnySigner = !isOfficialAnnouncements && chat.channelSettings?.onlyAdminsPost === false;

        const res = verifyChannelPost({
          expectedPubKey: chat.channelPubKey,
          allowedPubKeys: adminPubKeys,
          allowAnySigner,
          wireOrEnvelope: wire,
          seenEnvelopeIds: new Set(current.seenEnvelopeIds),
          transport,
        });
        if (!res.ok) {
          recordRouteLog({
            direction: 'receive',
            route: mapTransportToRoute(transport),
            outcome: 'rejected',
            envelopeId: env.id,
            chatTitle: chat.title,
            payloadKind: 'text',
            sizeBytes: wire.length,
            detail: res.code,
          });
          return { ok: false, detail: res.code };
        }
        const d = res.data;
        seenIdsRef.current.add(d.envelopeId);
        // A post older than everything kept was already removed by the 10-message limit.
        const kept = current.messages[chat.id] || [];
        if (d.event !== 'reaction' && kept.length >= KEEP_MESSAGES && kept.every((m) => d.timestamp < m.timestamp)) {
          return { ok: false, detail: 'older' };
        }
        const viewing = activeChatIdRef.current === chat.id;
        const isMine = d.senderPubKey === current.identity.ed25519Public;
        if (
          d.event === 'reaction' &&
          d.reactionTargetId &&
          d.reactionEmoji
        ) {
          const reactionUserId = deriveFingerprint(d.senderPubKey);
          const nextMessages = (current.messages[chat.id] || []).map((message) => {
            if (message.id !== d.reactionTargetId) return message;
            const reactions = { ...(message.reactions || {}) };
            const users = reactions[d.reactionEmoji!] || [];
            const nextUsers = d.reactionRemove
              ? users.filter((id) => id !== reactionUserId)
              : users.includes(reactionUserId)
                ? users
                : [...users, reactionUserId];
            if (nextUsers.length) reactions[d.reactionEmoji!] = nextUsers;
            else delete reactions[d.reactionEmoji!];
            return { ...message, reactions };
          });
          const nextState: GerehAppState = {
            ...current,
            chats: current.chats.map((c) =>
              c.id === chat.id
                ? { ...c, unreadCount: viewing ? 0 : c.unreadCount + 1 }
                : c
            ),
            messages: { ...current.messages, [chat.id]: nextMessages },
            seenEnvelopeIds: [...current.seenEnvelopeIds.slice(-2000), d.envelopeId],
          };
          stateRef.current = nextState;
          setState(nextState);
          return { ok: true, chatId: chat.id };
        }
        const nextState: GerehAppState = {
          ...current,
          chats: current.chats.map((c) =>
            c.id === chat.id
              ? {
                  ...c,
                  lastMessageAt: Math.max(c.lastMessageAt, d.timestamp),
                  unreadCount: viewing ? 0 : c.unreadCount + 1,
                }
              : c
          ),
          messages: {
            ...current.messages,
            [chat.id]: [
              ...(current.messages[chat.id] || []),
              {
                id: d.msgId,
                chatId: chat.id,
                senderId: d.isOfficialPublisher ? chat.id : deriveFingerprint(d.senderPubKey),
                senderName: d.isOfficialPublisher ? chat.title : d.senderName || 'عضو کانال',
                outgoing: isMine,
                text: d.text,
                media: d.media,
                replyTo: d.replyTo,
                timestamp: d.timestamp,
                status: 'delivered',
                transport,
                views: d.isOfficialPublisher ? 1 : undefined,
                proof: d.proof,
              },
            ],
          },
          seenEnvelopeIds: [...current.seenEnvelopeIds.slice(-2000), d.envelopeId],
        };
        stateRef.current = nextState;
        setState(nextState);
        if (d.media?.transfer && meshRef.current) void meshRef.current.storage.pin(d.media.transfer.id).catch(() => {});
        recordRouteLog({
          direction: 'receive',
          route: mapTransportToRoute(transport),
          outcome: 'delivered',
          envelopeId: d.envelopeId,
          chatTitle: chat.title,
          payloadKind: d.media?.kind === 'voice' ? 'voice' : d.media?.kind === 'image' ? 'image' : d.media ? 'file' : 'text',
          sizeBytes: wire.length,
          cipher: 'Ed25519 Signed',
          detail: 'پست کانال',
        });
        return { ok: true, chatId: chat.id };
      }
      return { ok: false, detail: 'نوع نامشخص' };
    },
    [acknowledgeMesh, notify]
  );

  ingestRef.current = ingest;

  const meshIdentityId = locked ? undefined : state?.identity?.id;
  useEffect(() => {
    setMeshStatus((prev) => (prev === EMPTY_MESH ? prev : EMPTY_MESH));
    if (!meshIdentityId) { setMesh(null); return; }
    const local = new LanMesh({
      space: meshIdentityId,
      identity: () => stateRef.current?.identity?.id === meshIdentityId ? stateRef.current.identity : null,
      shouldForward: () => stateRef.current?.settings.meshForward !== false,
      onStatus: setMeshStatus,
      onItem: async (item) => {
        const current = stateRef.current;
        if (!current?.identity || current.identity.id !== meshIdentityId || meshRef.current !== local) return;
        if (item.kind === 'envelope') {
          const wire = await item.body.text();
          if (meshRef.current === local) ingest(wire, 'mesh');
        } else if (item.kind === 'asset') {
          setAssetVersion((n) => n + 1);
          let referenced = false;
          for (const [chatId, list] of Object.entries(current.messages)) {
            for (const message of list) {
              if (message.media?.transfer?.id !== item.id) continue;
              referenced = true;
              if (message.outgoing || !message.proof) continue;
              const sender = current.contacts.find((c) => c.id === message.senderId);
              if (current.chats.some((c) => c.id === chatId && c.kind === 'direct') && sender) {
                void acknowledgeMesh(current.identity, message.proof.envelopeId, sender.mailboxTag, item.id).catch(() => {});
              }
            }
          }
          if (referenced) await local.storage.pin(item.id);
        } else if (item.kind === 'receipt') {
          try {
            const receipt = JSON.parse(await item.body.text()) as ReturnType<typeof signMeshReceipt>;
            if (receipt.to !== current.identity.mailboxTag || meshRef.current !== local) return;
            const target = current.chats.find((chat) => chat.kind === 'direct'
              && current.messages[chat.id]?.some((m) => m.outgoing && m.proof?.envelopeId === receipt.envelopeId));
            const contact = current.contacts.find((c) => c.id === target?.contactId);
            if (contact && verifyMeshReceipt(receipt, contact.ed25519Public)) markDelivered(receipt.envelopeId, true);
          } catch { /* Not a valid receipt. */ }
        } else if (item.kind === 'social') {
          const record = await readCyrusRecord(item);
          if (record && meshRef.current === local) {
            setCyrusRecords((prev) => mergeCyrusRecords(prev, [record]));
          }
        }
      },
    });
    meshRef.current = local;
    setMesh(local);
    void local.replay().catch(() => {});
    return () => {
      local.close();
      if (meshRef.current === local) meshRef.current = null;
    };
  }, [acknowledgeMesh, ingest, markDelivered, meshIdentityId]);

  const myCyrusPosts = useMemo(() => {
    const me = state?.identity?.ed25519Public;
    if (!me) return [];
    const latest = new Map<string, Extract<CyrusRecord['event'], { type: 'post' }>>();
    for (const record of cyrusRecords) {
      if (record.issuer !== me || record.event.type !== 'post' || record.event.expiresAt <= Date.now()) continue;
      if (!latest.has(record.event.id)) latest.set(record.event.id, record.event);
    }
    return [...latest.values()].sort((a, b) => b.createdAt - a.createdAt);
  }, [cyrusRecords, state?.identity?.ed25519Public]);
  const moderator = Boolean(state?.identity && isOwner(state.identity, state));
  const cyrusExtra = useMemo(() => {
    const list = myCyrusPosts.slice(0, 24).flatMap((post) => {
      const target = { author: state!.identity!.ed25519Public, postId: post.id };
      return [cyrusTopics.likeSub(target), cyrusTopics.commentSub(target)];
    });
    if (moderator) list.push(cyrusTopics.reports());
    return list;
  }, [myCyrusPosts, moderator, state?.identity]);
  const cyrusExtraRef = useRef<string[]>(cyrusExtra);
  cyrusExtraRef.current = cyrusExtra;
  // Global Cyrus feed engine over the public relays
  useEffect(() => {
    if (!meshIdentityId) { netRef.current = null; return; }
    const net = new CyrusNet({
      relay: () => relayRef.current,
      identity: () => stateRef.current?.identity ?? null,
      onRecords: (records) => setCyrusRecords((prev) => mergeCyrusRecords(prev, records)),
      onModeration: (event: ModerationEvent) => setState((prev) =>
        prev ? { ...prev, moderation: applyModeration(prev.moderation, event) } : prev),
      onReport: (report) => setCyrusReports((prev) =>
        prev.some((r) => r.sig === report.sig) ? prev : [report, ...prev].slice(0, 100)),
      onCommentOnMine: (comment) => {
        const cur = stateRef.current;
        if (!cur?.settings.notifications) return;
        const eventId = `cyrus-comment:${comment.issuer}:${comment.target.author}:${comment.target.postId}:${comment.id}`;
        if (!claimNotificationEvent(eventId)) return;
        const name = comment.profile.name || 'یک کاربر';
        notify(`کامنت جدید از ${name} روی ریلز شما`);
        if (document.hidden && cur.settings.systemNotifications !== false) {
          // The event was claimed above before the in-app toast. Do not claim it again.
          void showSystemNotification('کامنت جدید در ایران‌ستاگرام', `${name}: ${comment.text.slice(0, 80)}`, { tag: eventId });
        }
      },
      loadAsset: async (id) => meshRef.current?.storage.get(id),
      saveAsset: async (item) => {
        const local = meshRef.current;
        if (!local) return;
        await local.storage.put(item).catch(() => {});
        setAssetVersion((n) => n + 1);
      },
      cloudFetch: (ref, onProgress, signal) => {
        const { url } = resolveCloud(stateRef.current?.settings || { cloudUrl: '', vapidKey: '' });
        return url ? cloudFetchAsset(url, ref, onProgress, signal) : Promise.resolve(null);
      },
    }, () => ownerKeySet(stateRef.current));
    netRef.current = net;
    return () => {
      if (netRef.current === net) netRef.current = null;
    };
  }, [meshIdentityId, notify]);

  // Re-register reel providers and my channel snapshot whenever the relays (re)connect
  useEffect(() => {
    const net = netRef.current;
    if (!net || !relayStatus.connected) return;
    for (const post of myCyrusPosts.slice(0, 24)) net.registerAsset(post.asset, post.mime);
    const cur = stateRef.current;
    if (cur) net.republishChannel(cyrusRecords.filter((r) => r.issuer === cur.identity?.ed25519Public));
  }, [relayStatus.connected, myCyrusPosts, cyrusRecords]);

  // Queue sealed DMs for peers who are offline (opaque; decrypted only on their device)
  const cloudDeliver = useCallback(async (contact: Pick<Contact, 'ed25519Public'>, envelopeId: string, wire: string) => {
    const cur = stateRef.current;
    const { url } = resolveCloud(cur?.settings || { cloudUrl: '', vapidKey: '' });
    if (!cur?.identity || !url || !navigator.onLine) return;
    try {
      const stored = await cloudStoreEnvelope(url, contact.ed25519Public, envelopeId, wire);
      recordRouteLog({
        direction: 'send',
        route: 'worker',
        outcome: stored ? 'relayed' : 'failed',
        envelopeId,
        payloadKind: 'text',
        sizeBytes: wire.length,
        cipher: 'Double Ratchet',
        detail: stored ? 'در صندوق آفلاین ورکر ذخیره شد + اعلان پوش' : 'ذخیره در ورکر ناموفق بود',
      });
      if (stored) void cloudNotifyPush(url, cur.identity, contact.ed25519Public);
    } catch {
      recordRouteLog({
        direction: 'send',
        route: 'worker',
        outcome: 'failed',
        envelopeId,
        payloadKind: 'text',
        sizeBytes: wire.length,
        detail: 'ورکر در دسترس نبود',
      });
    }
  }, []);

  const drainInbox = useCallback(async (loud = false) => {
    const cur = stateRef.current;
    const { url } = resolveCloud(cur?.settings || { cloudUrl: '', vapidKey: '' });
    // Native keep-alive ticks are allowed to drain the encrypted inbox while the WebView is hidden.
    if (!cur?.identity || !url || !navigator.onLine) return 0;
    const pending = await cloudDrainInbox(url, cur.identity);
    let count = 0;
    for (const message of pending) if (ingest(message.wire, 'relay').ok) count += 1;
    if (loud) notify(count ? `${toFaDigits(count)} پیام منتظر تحویل شد.` : 'پیام جدیدی در صندوق نبود.');
    return count;
  }, [ingest, notify]);

  useEffect(() => {
    if (!meshIdentityId || locked) return;
    void drainInbox(false);
    const timer = window.setInterval(() => void drainInbox(false), 45_000);
    const onOnline = () => { void drainInbox(true); };
    const onVisible = () => { if (document.visibilityState === 'visible') void drainInbox(false); };
    const onServiceWorker = (event: MessageEvent) => {
      if (event.data?.type === 'INBOX_PULL') void drainInbox(false);
      if (event.data?.type === 'OPEN_CHAT' && typeof event.data.chatId === 'string' && event.data.chatId) {
        selectChatRef.current(event.data.chatId);
        setSection('chats');
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onServiceWorker);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onServiceWorker);
    };
  }, [meshIdentityId, locked, drainInbox]);

  useIncomingAlerts(state, !locked, activeChatIdRef, appHiddenRef, (banner) => {
    setAlertBanner(banner);
    window.setTimeout(() => {
      setAlertBanner((cur) => (cur?.chatId === banner.chatId && cur?.previewText === banner.previewText ? null : cur));
    }, 6500);
  });

  // Only the newest messages of every chat are kept, so storage never fills up.
  useEffect(() => {
    const current = stateRef.current;
    if (!current || locked) return;
    const { state: next, removed } = trimMessages(current);
    if (next === current) return;
    stateRef.current = next;
    setState(next);
    const storage = meshRef.current?.storage;
    if (storage) orphanedAssetIds(removed, next).forEach((id) => { void storage.delete(id).catch(() => {}); });
  }, [state?.messages, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Older versions stored full-size profile pictures, which filled the storage.
  const shrunkPictures = useRef(false);
  useEffect(() => {
    if (shrunkPictures.current || locked || !state?.identity) return;
    shrunkPictures.current = true;
    void (async () => {
      const current = stateRef.current;
      if (!current) return;
      const smaller = new Map<string, string>();
      for (const item of [...current.chats, ...current.contacts]) {
        const url = item.avatarUrl;
        if (url?.startsWith('data:image/') && url.length > 40_000 && !smaller.has(url)) {
          smaller.set(url, await shrinkImageDataUrl(url).catch(() => url));
        }
      }
      const latest = stateRef.current;
      if (!smaller.size || !latest) return;
      const swap = <T extends { avatarUrl?: string }>(item: T): T => (smaller.has(item.avatarUrl || '') ? { ...item, avatarUrl: smaller.get(item.avatarUrl || '') } : item);
      const next = { ...latest, chats: latest.chats.map(swap), contacts: latest.contacts.map(swap) };
      stateRef.current = next;
      setState(next);
    })();
  }, [locked, state?.identity?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    configureDownloads({
      getSettings: () => stateRef.current?.settings,
      notify,
      saveTransfer: (media) => downloadLargeRef.current(media),
    });
  }, [notify]);

  // Android back button: one step back; at the root the app goes to background (not closed).
  useEffect(() => onNative('backButton', () => {
    if (!handleBack()) void nativeBridge()?.moveToBackground();
  }), [handleBack]);
  useEffect(() => onNative('appState', ({ active }) => {
    appHiddenRef.current = !active;
    if (active) { botPollRef.current(); void drainInbox(false); }
  }), [drainInbox]);
  // The keep-alive service ticks while hidden, because WebView timers are throttled.
  useEffect(() => onNative('tick', () => {
    botPollRef.current();
    void drainInbox(false);
    // Native notification delivery remains available through bridge.showNotification.
  }), [drainInbox]);
  useEffect(() => onNative('notificationTap', ({ chatId }) => {
    if (chatId) window.setTimeout(() => selectChatRef.current(chatId), 300);
  }), []);

  useEffect(() => enableNativeDownloads(), []);
  // Ask for notification permission right after installation, then keep receiving in background.
  const keepAliveEnabled = state?.settings?.keepAliveBackground !== false;
  useEffect(() => {
    if (!isNativeApp()) return;
    void (async () => {
      const granted = await requestNotificationPermission();
      const bridge = nativeBridge();
      if (!bridge) return;
      if (!granted || !keepAliveEnabled) { await bridge.stopKeepAlive(); return; }
      await bridge.startKeepAlive();
      if (!localStorage.getItem('pasargad_battery_asked_v1')) {
        localStorage.setItem('pasargad_battery_asked_v1', '1');
        await bridge.requestBatteryExemption();
      }
    })().catch(() => {});
  }, [keepAliveEnabled]);

  const unreadTotal = state ? state.chats.reduce((sum, c) => sum + (c.id === activeChatId ? 0 : c.unreadCount || 0), 0) : 0;
  useEffect(() => { void setAppBadge(unreadTotal); }, [unreadTotal]);

  const syncRelay = useCallback(
    (loud = false) => {
      const current = stateRef.current;
      if (!current?.identity) return;
      const tags = [current.identity.mailboxTag];
      current.chats.forEach((c) => {
        if (c.kind === 'group') tags.push(deriveMailboxTag(`group:${c.id}`));
        if (c.kind === 'channel' && c.channelId) tags.push(deriveMailboxTag(`channel:${c.channelId}`));
      });
      const pulled = pullFromBlindRelay(tags, new Set(current.seenEnvelopeIds), current.identity.mailboxTag);
      let count = 0;
      pulled.forEach((env) => {
        if (ingest(env.wire, 'relay').ok) count += 1;
      });
      setRelayPool(readBlindRelayPool());
      if (loud) notify(count ? `${toFaDigits(count)} پیام جدید دریافت شد.` : 'پیام جدیدی نبود.');
    },
    [ingest, notify]
  );

  const mqttEnabled = Boolean(
    state?.identity && browserOnline &&
      !locked && !state.settings.meshOnly &&
      state.transport.online &&
      state.transport.relayEnabled &&
      state.transport.internetPermissionGranted &&
      state.relays.some((r) => r.kind === 'mqtt-websocket' && r.enabled)
  );
  const brokerUrls = useMemo(
    () =>
      (state?.relays || [])
        .filter((r) => r.kind === 'mqtt-websocket' && r.enabled)
        .map((r) => r.url),
    [state?.relays]
  );
  const brokerKey = brokerUrls.join('|');
  const topicsKey = state ? relayTopics(state, cyrusExtra).join('|') : '';

  // Persist the public feed (reels/comments are public content; DMs stay in the encrypted vault)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const keep = cyrusRecords.filter((r) => r.event.type !== 'like' || r.event.active).slice(0, 900);
        localStorage.setItem(CYRUS_FEED_KEY, JSON.stringify(capBySize(keep, 300_000)));
      } catch { /* storage full — feed cache is optional */ }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [cyrusRecords]);
  useEffect(() => {
    try { localStorage.setItem(CYRUS_REPORTS_KEY, JSON.stringify(cyrusReports.slice(0, 100))); } catch { /* noop */ }
  }, [cyrusReports]);

  useEffect(() => {
    if (!mqttEnabled) {
      relayRef.current?.close(true);
      relayRef.current = null;
      setRelayStatus((prev) => (prev === EMPTY_RELAY ? prev : EMPTY_RELAY));
      return;
    }
    if (!relayRef.current) {
      relayRef.current = new PublicMqttRelay(
        {
          onStatus: setRelayStatus,
          onMessage: (topic, payload) => {
            // 0. Global Cyrus/Iranstagram feed (reels, likes, follows, comments, moderation, reel media)
            if (isCyrusNetTopic(topic)) {
              netRef.current?.handleMessage(topic, payload);
              return;
            }
            // 0b. Signed real channel subscribe/unsubscribe events (deduplicated by Ed25519 pubkey)
            if (topic.startsWith('gereh/v2/chsub/')) {
              try {
                const sub = JSON.parse(payload) as SignedChannelSubscription;
                if (!verifyChannelSubscription(sub)) return;
                setState((prev) => {
                  if (!prev) return prev;
                  let changed = false;
                  const chats = prev.chats.map((c) => {
                    const chId = c.channelId || c.id;
                    if (c.kind !== 'channel' || chId !== sub.channelId) return c;
                    const existingKeys = new Set(c.subscriberKeys || []);
                    const has = existingKeys.has(sub.ed25519Public);
                    if (sub.active && has) return c;
                    if (!sub.active && !has) return c;
                    if (sub.active) existingKeys.add(sub.ed25519Public);
                    else existingKeys.delete(sub.ed25519Public);
                    changed = true;
                    return { ...c, subscriberKeys: [...existingKeys], estimatedSubscribers: existingKeys.size };
                  });
                  return changed ? { ...prev, chats } : prev;
                });
              } catch { /* ignore malformed chsub */ }
              return;
            }
            // 1. Short-link retained response
            if (topic.startsWith(SHORT_TOPIC_PREFIX)) {
              const tag = topic.slice(SHORT_TOPIC_PREFIX.length);
              const waiters = shortWaitersRef.current.get(tag);
              if (waiters) waiters.forEach((fn) => fn(payload));
              return;
            }
            // 2. Live short-link lookup query from another device
            if (topic.startsWith(SHORT_QUERY_PREFIX)) {
              const tag = topic.slice(SHORT_QUERY_PREFIX.length);
              const cur = stateRef.current;
              if (!cur) return;
              for (const item of buildOwnedShortLinks(cur)) {
                if (shortCodeTopicTag(item.code) === tag) {
                  relayRef.current?.publish(
                    `${SHORT_TOPIC_PREFIX}${tag}`,
                    sealShortLinkPayload(item.code, item.payload),
                    true
                  );
                }
              }
              return;
            }
            // 3. Delivery ACK
            if (topic.includes('/ack/')) return markDelivered(payload.trim());
            // 4. Nearby discovery announcement
            if (payload.startsWith('GEREH-NEARBY:')) {
              try {
                const info = JSON.parse(payload.slice('GEREH-NEARBY:'.length)) as {
                  card: ContactCard;
                  medium?: 'wifi-direct' | 'bluetooth-le';
                };
                const cur = stateRef.current;
                if (!cur || info.card.ed25519Public === cur.identity?.ed25519Public) return;
                setNearby((prev) => [
                  ...prev.filter((p) => p.card.ed25519Public !== info.card.ed25519Public),
                  {
                    tabId: `relay-${info.card.ed25519Public.slice(0, 10)}`,
                    card: info.card,
                    mailboxTag: deriveMailboxTag(info.card.x25519Public),
                    medium: info.medium || 'wifi-direct',
                    signalDbm: -48,
                    seenAt: Date.now(),
                  },
                ]);
              } catch {
                /* ignore */
              }
              return;
            }
            // 5. Encrypted / signed message envelope
            if (payload.startsWith('GEREH1:')) ingest(payload, 'relay');
          },
        },
        brokerUrls
      );
    }
    relayRef.current.connect();
    const cur = stateRef.current;
    if (cur) relayRef.current.setSubscriptions(relayTopics(cur, cyrusExtraRef.current));
  }, [mqttEnabled, brokerKey, locked, markDelivered, ingest]);

  useEffect(() => {
    if (relayRef.current && topicsKey) {
      const cur = stateRef.current;
      if (cur) relayRef.current.setSubscriptions(relayTopics(cur, cyrusExtraRef.current));
    }
  }, [topicsKey]);

  useEffect(() => {
    void meshRef.current?.replay(['envelope']).catch(() => {});
  }, [topicsKey]);

  // Publish all owned short-link records whenever connected or identity/chats change
  const shortLinksSignature = state
    ? buildOwnedShortLinks(state)
        .map((x) => `${x.code}:${x.payload}`)
        .join('|')
    : '';
  useEffect(() => {
    if (!stateRef.current) return;
    for (const item of buildOwnedShortLinks(stateRef.current)) {
      saveShortLinkLocal(item.code, item.payload);
      if (relayStatus.connected) {
        relayRef.current?.publish(
          `${SHORT_TOPIC_PREFIX}${shortCodeTopicTag(item.code)}`,
          sealShortLinkPayload(item.code, item.payload),
          true
        );
      }
    }
  }, [relayStatus.connected, shortLinksSignature]);

  useEffect(() => {
    return () => {
      relayRef.current?.close(true);
      relayRef.current = null;
    };
  }, []);

  // Zemzeme / Bitchat-inspired Nostr NIP-01 ephemeral relay pool
  useEffect(() => {
    if (locked || !mqttEnabled) {
      nostrRef.current?.close(true);
      nostrRef.current = null;
      setNostrStatus((prev) => (prev === null ? prev : null));
      return;
    }
    if (!nostrRef.current) {
      nostrRef.current = new NostrRelayPool({
        onStatus: setNostrStatus,
        onEnvelope: (_tag, payload) => {
          if (payload.startsWith('GEREH1:')) ingest(payload, 'relay');
        },
      });
    }
    nostrRef.current.connect();
    const cur = stateRef.current;
    if (cur?.identity) {
      const tags = [
        cur.identity.mailboxTag,
        ...cur.chats.flatMap((c) => [
          ...(c.kind === 'group' ? [deriveMailboxTag(`group:${c.id}`)] : []),
          ...(c.kind === 'channel' && c.channelId ? [deriveMailboxTag(`channel:${c.channelId}`)] : []),
        ]),
      ];
      nostrRef.current.subscribeTags(tags);
    }
  }, [locked, mqttEnabled, topicsKey, ingest]);

  useEffect(() => {
    return () => {
      nostrRef.current?.close(true);
      nostrRef.current = null;
    };
  }, []);

  // Built-in /ws/mesh Blind Relay + Serval DTN anti-entropy + Meshtastic traceroute
  const myIdentityId = state?.identity?.id || '00000000';
  useEffect(() => {
    if (locked) {
      localRelayRef.current?.close();
      localRelayRef.current = null;
      setLocalRelayStatus((prev) => (prev === null ? prev : null));
      return;
    }
    if (!localRelayRef.current) {
      localRelayRef.current = new LocalMeshRelayClient(myIdentityId, {
        onStatus: setLocalRelayStatus,
        onBlindEnvelope: (_topic, _id, wire) => {
          if (wire.startsWith('GEREH1:')) ingest(wire, 'relay');
        },
        onDtnBundle: (bundle) => {
          try {
            const text = bytesToUtf8(bundle.payload);
            if (text.startsWith('GEREH1:')) ingest(text, 'mesh');
          } catch { /* ignore non-text bundle */ }
        },
        onNostrEvent: (ev) => {
          if (verifyNostrEvent(ev) && ev.content.startsWith('GEREH1:')) {
            ingest(ev.content, 'relay');
          }
        },
      });
    }
    localRelayRef.current.setNodeId(myIdentityId);
    localRelayRef.current.connect();
    const cur = stateRef.current;
    if (cur?.identity) {
      const tags = [
        cur.identity.mailboxTag,
        ...cur.chats.flatMap((c) => [
          ...(c.kind === 'group' ? [deriveMailboxTag(`group:${c.id}`)] : []),
          ...(c.kind === 'channel' && c.channelId ? [deriveMailboxTag(`channel:${c.channelId}`)] : []),
        ]),
      ];
      localRelayRef.current.subscribeTopics(tags);
    }
  }, [locked, myIdentityId, topicsKey, ingest]);

  useEffect(() => {
    return () => {
      localRelayRef.current?.close();
      localRelayRef.current = null;
    };
  }, []);

  // Real Web Bluetooth LE (BLE GATT) direct offline transport
  useEffect(() => {
    if (!bleRef.current) {
      bleRef.current = new BluetoothMeshClient({
        onStatus: setBluetoothStatus,
        onMessage: (wire, deviceName) => {
          const decoded = decodeWirePacket(wire);
          recordRouteLog({
            direction: 'receive',
            route: 'bluetooth',
            outcome: 'delivered',
            envelopeId: decoded?.id || '',
            payloadKind: 'text',
            sizeBytes: wire.length,
            cipher: 'ChaCha20-Poly1305',
            detail: deviceName ? `از دستگاه بلوتوث: ${deviceName}` : 'دریافت از بلوتوث BLE',
          });
          ingestRef.current(wire, 'mesh');
        },
      });
      setBluetoothStatus(bleRef.current.getSnapshot());
    }
    return () => {
      bleRef.current?.disconnect(true);
      bleRef.current = null;
    };
  }, []);

  // BroadcastChannel bus for instant same-browser multi-tab delivery & nearby discovery
  useEffect(() => {
    const bus = new PluggableTransportBus({
      onPeerAnnouncement: (peer) =>
        setNearby((prev) => [...prev.filter((p) => p.card.ed25519Public !== peer.card.ed25519Public), peer]),
      onSameIdentityDetected: () => {
        if (!isIsolatedDeviceTab() && !dismissedDupRef.current) setDupDetected(true);
      },
      onIncomingEnvelope: (frame) => {
        ingest(frame.wire, frame.transport);
      },
      onDeliveryAck: markDelivered,
      onPresenceQuery: () => {
        const cur = stateRef.current;
        if (cur?.identity) bus.announcePresence(identityToCard(cur.identity), cur.identity.mailboxTag);
      },
    });
    busRef.current = bus;

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === 'gereh_blind_relay_pool_v1') {
        setRelayPool(readBlindRelayPool());
        syncRelay(false);
      }
    };
    window.addEventListener('storage', onStorage);

    const heartbeat = window.setInterval(() => {
      const cur = stateRef.current;
      if (cur?.identity) {
        bus.setMyEdPub(cur.identity.ed25519Public);
        bus.announcePresence(identityToCard(cur.identity), cur.identity.mailboxTag);
        if (cur.settings.nearbyRoomCode && cur.transport.online) {
          relayRef.current?.publish(
            `${RELAY_PREFIX}/nearby/${cur.settings.nearbyRoomCode}`,
            `GEREH-NEARBY:${JSON.stringify({ card: { ...identityToCard(cur.identity), avatarUrl: undefined }, at: Date.now() })}`
          );
        }
      }
      setNearby((prev) => {
        if (!prev.length) return prev;
        const cutoff = Date.now() - 12_000;
        const filtered = prev.filter((p) => p.seenAt > cutoff);
        return filtered.length === prev.length ? prev : filtered;
      });
    }, 4000);

    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener('storage', onStorage);
      bus.close();
      busRef.current = null;
    };
  }, [ingest, markDelivered, syncRelay]);

  // Persistent outbox retry
  useEffect(() => {
    if (!relayStatus.connected) return;
    const flush = () => {
      const cur = stateRef.current;
      if (!cur?.identity) return;
      const cutoff = Date.now() - 6 * 60 * 60 * 1000;
      Object.entries(cur.messages).forEach(([chatId, list]) => {
        const chat = cur.chats.find((c) => c.id === chatId);
        if (!chat) return;
        list.forEach((m) => {
          if (!m.outgoing || m.status === 'delivered' || m.timestamp < cutoff || m.media?.transfer) return;
          if (!m.proof?.wirePacket.startsWith('GEREH1:')) return;
          if ((outboxRef.current[m.id] || 0) >= 6) return;
          let topic: string | null = null;
          if (chat.kind === 'direct' && chat.contactId) {
            const c = cur.contacts.find((x) => x.id === chat.contactId);
            if (c && !c.isSimulatedPeer) topic = `${RELAY_PREFIX}/dm/${c.mailboxTag}`;
          } else if (chat.kind === 'group') {
            topic = `${RELAY_PREFIX}/g/${m.proof.mailboxTag}`;
          } else if (chat.kind === 'channel' && chat.channelId) {
            topic = `${RELAY_PREFIX}/ch/${m.proof.mailboxTag}`;
          }
          if (topic && relayRef.current?.publish(topic, m.proof.wirePacket)) {
            outboxRef.current[m.id] = (outboxRef.current[m.id] || 0) + 1;
            if (m.status === 'queued') {
              setState((prev) =>
                prev
                  ? {
                      ...prev,
                      messages: {
                        ...prev.messages,
                        [chatId]: (prev.messages[chatId] || []).map((item) =>
                          item.id === m.id && item.status === 'queued'
                            ? { ...item, status: 'relayed' }
                            : item
                        ),
                      },
                    }
                  : prev
              );
            }
          }
        });
      });
    };
    flush();
    const timer = window.setInterval(flush, 20_000);
    return () => window.clearInterval(timer);
  }, [relayStatus.connected]);

  const activeChat = useMemo(
    () => state?.chats.find((c) => c.id === activeChatId) || null,
    [state, activeChatId]
  );
  const activeContact = useMemo(
    () => (activeChat?.contactId && state ? state.contacts.find((c) => c.id === activeChat.contactId) : undefined),
    [activeChat, state]
  );

  const completeOnboarding = (identity: LocalIdentity) => {
    const initial = buildInitialState(identity, { isGuest: isolatedMode });
    seenIdsRef.current = new Set(initial.seenEnvelopeIds);
    stateRef.current = initial;
    setState(initial);
    setActiveChatId(initial.chats[0]?.id || null);
    notify(`خوش آمدید ${identity.displayName}!`);
    void requestNotificationPermission();
  };

  const unlock = (code: string) => {
    const loaded = loadVault(code);
    if (!loaded) return false;
    passcodeRef.current = code;
    const migrated = upgradeStateIfNeeded(loaded);
    seenIdsRef.current = new Set(migrated.seenEnvelopeIds);
    stateRef.current = migrated;
    setState(migrated);
    setLocked(false);
    setActiveChatId(migrated.chats[0]?.id || null);
    return true;
  };

  const wipeAll = () => {
    const space = stateRef.current?.identity?.id || readMediaSpace();
    meshRef.current?.close();
    if (space) void new MeshStorage(space).clear().catch(() => {});
    void clearVaultMedia().catch(() => {});
    wipeVaultCompletely();
    passcodeRef.current = undefined;
    seenIdsRef.current = new Set();
    stateRef.current = null;
    setState(null);
    setActiveChatId(null);
    setSettingsOpen(false);
    setLocked(false);
  };

  const selectChat = (chatId: string) => {
    setSection('chats');
    setActiveChatId(chatId);
    setMobileShowChat(true);
    const selected = stateRef.current?.chats.find((chat) => chat.id === chatId);
    if (selected?.connectChannelId) {
      // Refresh exact Telegram media when the channel is opened. If the live
      // relay is older, the cached snapshot remains available as fallback.
      window.setTimeout(() => { void refreshConnectChannel(selected.connectChannelId!).catch(() => {}); }, 0);
    }
    setState((prev) =>
      prev ? { ...prev, chats: prev.chats.map((c) => (c.id === chatId ? { ...c, unreadCount: 0 } : c)) } : prev
    );
  };

  selectChatRef.current = selectChat;

  const addContactCard = (card: ContactCard, verified = false) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    if (card.ed25519Public === cur.identity.ed25519Public) return;
    const existing = cur.contacts.find((c) => c.ed25519Public === card.ed25519Public);
    if (existing) {
      const nextState: GerehAppState = {
        ...cur,
        contacts: cur.contacts.map((c) => c.id === existing.id ? {
          ...c,
          displayName: card.displayName || c.displayName,
          handle: card.handle || c.handle,
          avatarColor: card.avatarColor || c.avatarColor,
          avatarUrl: card.avatarUrl || c.avatarUrl,
          x25519Public: card.x25519Public || c.x25519Public,
        } : c),
        chats: cur.chats.map((c) => c.contactId === existing.id ? {
          ...c,
          title: card.displayName || c.title,
          subtitle: card.handle || c.subtitle,
          avatarColor: card.avatarColor || c.avatarColor,
          avatarUrl: card.avatarUrl || c.avatarUrl,
        } : c),
      };
      stateRef.current = nextState;
      setState(nextState);
      selectChat(`dm-${existing.id}`);
      return;
    }
    const id = deriveFingerprint(card.ed25519Public);
    const contact: Contact = {
      id,
      displayName: card.displayName,
      handle: card.handle,
      avatarColor: card.avatarColor,
      avatarUrl: card.avatarUrl,
      ed25519Public: card.ed25519Public,
      x25519Public: card.x25519Public,
      mailboxTag: deriveMailboxTag(card.x25519Public),
      verified,
      isNearbyOnline: nearby.some((p) => p.card.ed25519Public === card.ed25519Public),
      addedAt: Date.now(),
      ratchet: initDoubleRatchet(cur.identity, card.ed25519Public, card.x25519Public),
    };
    const chatId = `dm-${id}`;
    const chat: Chat = {
      id: chatId,
      kind: 'direct',
      title: card.displayName,
      subtitle: card.handle,
      avatarColor: card.avatarColor,
      avatarUrl: card.avatarUrl,
      contactId: id,
      unreadCount: 0,
      lastMessageAt: Date.now(),
    };
    const nextState: GerehAppState = {
      ...cur,
      contacts: [contact, ...cur.contacts],
      chats: [chat, ...cur.chats],
      messages: { ...cur.messages, [chatId]: [] },
    };
    stateRef.current = nextState;
    setState(nextState);
    selectChat(chatId);
    notify(`${card.displayName} به مخاطبان اضافه شد.`);
    window.setTimeout(() => syncRelay(false), 120);
  };

  const routeEnvelope = (proof: NonNullable<ChatMessage['proof']>, topic: string, localOnly: boolean, asset?: MeshItem) => {
    const payloadKind = asset ? 'file' : 'text';
    const cipherLabel =
      proof.protocol === 'sender-key-v1'
        ? 'Sender Key'
        : proof.protocol === 'ed25519-broadcast'
        ? 'Ed25519'
        : 'Double Ratchet';

    const local = meshRef.current;
    if (local) {
      const peerCount = meshStatus.peers.filter((p) => p.state === 'connected').length;
      void (async () => {
        await local.publish(await makeMeshItem('envelope', new Blob([proof.wirePacket])));
        if (asset) {
          await local.publish({ ...asset, expiresAt: Date.now() + MESH_LIFETIME, keep: true, private: false });
          setAssetVersion((n) => n + 1);
        }
        recordRouteLog({
          direction: 'send',
          route: 'wifi-lan',
          outcome: peerCount > 0 ? 'relayed' : 'queued',
          envelopeId: proof.envelopeId,
          payloadKind,
          sizeBytes: asset ? asset.bytes : proof.totalBytes,
          cipher: `${cipherLabel} · BTP`,
          detail:
            peerCount > 0
              ? `پخش در ${toFaDigits(peerCount)} دستگاه متصل وای‌فای/LAN`
              : 'در صف آفلاین محلی ذخیره شد (در انتظار همتا)',
        });
      })().catch(() => notify('ثبت در صف محلی انجام نشد. فضای ذخیره‌سازی را بررسی کنید.'));
    }

    if (!asset) {
      depositToBlindRelay({
        id: proof.envelopeId,
        mailboxTag: proof.mailboxTag,
        relayId: 'relay-local-blind',
        wire: proof.wirePacket,
        previewHex: proof.ciphertextPreviewHex,
      });
      busRef.current?.broadcastEnvelope(proof.envelopeId, proof.mailboxTag, proof.wirePacket, 'nearby');
      recordRouteLog({
        direction: 'send',
        route: 'broadcast',
        outcome: 'relayed',
        envelopeId: proof.envelopeId,
        payloadKind,
        sizeBytes: proof.totalBytes,
        cipher: cipherLabel,
      });

      // Bluetooth LE GATT direct offline path (if paired)
      if (bleRef.current?.getSnapshot().connected) {
        void bleRef.current.sendEncryptedWire(proof.wirePacket).then((ok) => {
          recordRouteLog({
            direction: 'send',
            route: 'bluetooth',
            outcome: ok ? 'relayed' : 'failed',
            envelopeId: proof.envelopeId,
            payloadKind,
            sizeBytes: proof.totalBytes,
            cipher: `${cipherLabel} · BLE`,
          });
        });
      }

      // Built-in /ws/mesh blind relay + signed Serval Rhizome DTN bundle
      const curIdentity = stateRef.current?.identity;
      const wsSent = Boolean(localRelayRef.current?.publishBlindEnvelope(proof.mailboxTag, proof.envelopeId, proof.wirePacket));
      if (wsSent) {
        recordRouteLog({
          direction: 'send',
          route: 'ws-relay',
          outcome: 'relayed',
          envelopeId: proof.envelopeId,
          payloadKind,
          sizeBytes: proof.totalBytes,
          cipher: cipherLabel,
        });
      }

      if (curIdentity) {
        try {
          const bundle = createSignedDtnBundle({
            identity: curIdentity,
            logicalName: `env-${proof.envelopeId}`,
            service: proof.protocol === 'ed25519-broadcast' ? 'channel' : 'meshms',
            payload: utf8ToBytes(proof.wirePacket),
            recipientTag: proof.mailboxTag,
            priority: 2,
          });
          const dtnRes = localRelayRef.current?.publishDtnBundle(bundle);
          recordRouteLog({
            direction: 'send',
            route: 'dtn',
            outcome: dtnRes?.pushed ? 'relayed' : 'queued',
            envelopeId: proof.envelopeId,
            payloadKind,
            sizeBytes: bundle.manifest.size,
            cipher: 'Ed25519 Manifest',
            hops: meshHopLimit,
            detail: dtnRes?.pushed ? 'در رله DTN ذخیره شد' : 'در صندوق آفلاین DTN ماند',
          });
        } catch {
          /* ignore oversized bundle */
        }
      }
    }

    if (!localOnly) {
      const mqttConnected = Boolean(relayRef.current?.getSnapshot().connected);
      relayRef.current?.publish(topic, proof.wirePacket);
      recordRouteLog({
        direction: 'send',
        route: 'mqtt',
        outcome: mqttConnected ? 'relayed' : 'queued',
        envelopeId: proof.envelopeId,
        payloadKind,
        sizeBytes: proof.totalBytes,
        cipher: cipherLabel,
        detail: mqttConnected
          ? `بروکرهای متصل: ${toFaDigits(relayRef.current?.getSnapshot().connectedBrokers.length || 0)}`
          : 'رله MQTT آفلاین است؛ در صف ماند',
      });

      // Mirror already-E2EE-encrypted ciphertext over Zemzeme/Bitchat Nostr relays
      if (nostrRef.current) {
        const { event, sentTo } = nostrRef.current.publishEncrypted(proof.mailboxTag, proof.wirePacket);
        localRelayRef.current?.publishNostrEvent(event);
        recordRouteLog({
          direction: 'send',
          route: 'nostr',
          outcome: sentTo > 0 ? 'relayed' : 'queued',
          envelopeId: proof.envelopeId,
          payloadKind,
          sizeBytes: proof.totalBytes,
          cipher: `${cipherLabel} · NIP-01`,
          detail: sentTo > 0 ? `ارسال به ${toFaDigits(sentTo)} رله Nostr` : 'در انتظار اتصال رله Nostr',
        });
      }
    }
  };

  const downloadLarge = async (media: MediaAttachment) => {
    const local = meshRef.current;
    if (!local || !media.transfer) return;
    try {
      const item = await local.storage.get(media.transfer.id);
      if (!item) { notify('فایل هنوز کامل نرسیده است. اتصال محلی را باز نگه دارید.'); return; }
      const bridge = nativeBridge();
      if (bridge) {
        const blob = await openAsset(item, media.transfer, media.mimeType);
        const saved = await bridge.saveFile({ fileName: media.name, mimeType: media.mimeType || 'application/octet-stream', base64: await blobToBase64(blob), open: true });
        notify(`ذخیره شد: ${saved.path}`);
        return;
      }
      const url = URL.createObjectURL(await openAsset(item, media.transfer));
      const link = document.createElement('a');
      link.href = url;
      link.download = media.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      notify('باز کردن فایل ممکن نبود. از فرستنده بخواهید فایل را دوباره بفرستد.');
    }
  };

  const commit = (next: GerehAppState) => {
    stateRef.current = next;
    setState(next);
    return next;
  };

  const sendToAi = async (payload: { text: string; media?: MediaAttachment }) => {
    const current = stateRef.current;
    if (!current) return false;
    const outgoing = { ...aiMessage(payload.text, true), ...(payload.media ? { media: payload.media } : {}) };
    const withOutgoing = commit(appendChatMessage(current, AI_CHAT_ID, outgoing, true));
    setAiBusy(true);
    const reply = await askAi(withOutgoing.settings, buildAiMessages(withOutgoing.messages[AI_CHAT_ID] || []));
    setAiBusy(false);
    const viewing = activeChatIdRef.current === AI_CHAT_ID && !appHiddenRef.current && document.visibilityState === 'visible';
    commit(appendChatMessage(stateRef.current || withOutgoing, AI_CHAT_ID,
      aiMessage(reply.ok ? reply.text! : reply.error!, false, reply.ok ? 'ai-reply' : 'ai-error'), viewing));
    return true;
  };

  /** Plain bytes of an attachment picked in the composer (inline data or a large local asset). */
  const botFileFrom = async (media?: MediaAttachment, asset?: MeshItem): Promise<OutgoingBotFile | null> => {
    if (!media) return null;
    let blob: Blob | null = null;
    if (asset && media.transfer) blob = await openAsset(asset, media.transfer, media.mimeType);
    else if (media.dataUrl.startsWith('data:')) blob = await (await fetch(media.dataUrl)).blob();
    if (!blob || !blob.size) return null;
    const mimeType = (media.mimeType || blob.type || 'application/octet-stream').split(';')[0];
    return { blob, name: media.name || 'file', mimeType, kind: outgoingKind({ ...media, mimeType }) };
  };

  downloadLargeRef.current = (media) => { void downloadLarge(media); };

  const sendMessage = async (payload: { text: string; media?: MediaAttachment; replyTo?: MessageReplyRef; asset?: MeshItem }) => {
    const chatId = activeChatIdRef.current;
    const botStart = stateRef.current;
    const botChat = botStart?.chats.find((c) => c.id === chatId);
    if (botChat?.aiAssistant) return sendToAi(payload);
    if (botChat?.botPlatform) {
      const platform = botChat.botPlatform;
      if (payload.asset && meshRef.current) await meshRef.current.storage.put({ ...payload.asset, keep: true, private: true }).catch(() => {});
      const withOutgoing = commit(appendBotOutgoing(botStart!, platform, botOutgoingMessage(platform, payload.text, payload.media)));
      let result: { ok: boolean; error?: string };
      try {
        const file = await botFileFrom(payload.media, payload.asset);
        result = payload.media
          ? file ? await sendBotFile(withOutgoing.settings, platform, file, payload.text) : { ok: false, error: 'این نوع پیوست قابل ارسال به ربات نیست.' }
          : await sendBotMessage(withOutgoing.settings, platform, payload.text);
      } catch {
        result = { ok: false, error: 'خواندن یا ارسال فایل انجام نشد.' };
      }
      // Only failures get a bubble: a status line per message would use up half of the 10 kept messages.
      const latestState = stateRef.current || withOutgoing;
      const appended = result.ok
        ? latestState
        : appendBotMessages(latestState, platform, [botReplyMessage(platform, result.error || 'ارسال انجام نشد.')]);
      commit(activeChatIdRef.current === botChatId(platform) ? markBotChatRead(appended, platform) : appended);
      notify(result.ok ? 'پیام مستقیم به ربات ارسال شد.' : (result.error || 'ارسال انجام نشد.'));
      return result.ok;
    }
    const ownerId = stateRef.current?.identity?.id;
    if (payload.asset) {
      const local = meshRef.current;
      if (!local) { notify('فضای فایل محلی هنوز آماده نیست.'); return false; }
      try {
        await local.storage.put({ ...payload.asset, keep: true, private: true });
        setAssetVersion((n) => n + 1);
      } catch {
        notify('فضای کافی برای ذخیرهٔ فایل وجود ندارد.');
        return false;
      }
    }
    const cur = stateRef.current;
    const activeChat = cur?.chats.find((c) => c.id === chatId) || null;
    if (activeChat?.connectChannelId) return false;
    if (!cur?.identity || cur.identity.id !== ownerId || !activeChat) return false;
    const identity = cur.identity;
    const localOnly = Boolean(cur.settings.meshOnly || payload.media?.transfer || !cur.transport.online || !navigator.onLine);
    const path: TransportMode = localOnly ? 'mesh' : 'relay';
    const sentStatus = !localOnly && relayRef.current?.getSnapshot().connected ? 'relayed' as const : 'queued' as const;
    const msgId = `msg-${bytesToHex(randomBytes(6))}`;
    const now = Date.now();
    const base = {
      id: msgId,
      chatId: activeChat.id,
      outgoing: true,
      text: payload.text,
      media: payload.media,
      replyTo: payload.replyTo,
      timestamp: now,
      transport: path,
    };

    if (activeChat.kind === 'saved') {
      const msg: ChatMessage = {
        ...base,
        senderId: identity.id,
        senderName: 'پیام‌های ذخیره‌شده',
        status: 'delivered',
        transport: 'manual',
        proof: sealLocalNoteProof(payload.text, payload.media),
      };
      setState((prev) =>
        prev
          ? {
              ...prev,
              chats: prev.chats.map((c) => (c.id === activeChat.id ? { ...c, lastMessageAt: now } : c)),
              messages: { ...prev.messages, [activeChat.id]: [...(prev.messages[activeChat.id] || []), msg] },
            }
          : prev
      );
      return;
    }

    if (activeChat.kind === 'direct' && activeChat.contactId) {
      const liveContact = cur.contacts.find((c) => c.id === activeChat.contactId);
      if (!liveContact) return;
      const sealed = sealDirectMessage({
        sender: identity,
        recipientX25519Pub: liveContact.x25519Public,
        ratchet: liveContact.ratchet,
        msgId,
        timestamp: now,
        text: payload.text,
        replyTo: payload.replyTo,
        media: payload.media,
        transport: path,
      });
      seenIdsRef.current.add(sealed.envelope.id);
      const dmTopic = `${RELAY_PREFIX}/dm/${liveContact.mailboxTag}`;
      const nextState: GerehAppState = {
        ...cur,
        contacts: cur.contacts.map((c) =>
          c.id === liveContact.id ? { ...c, ratchet: sealed.nextRatchet } : c
        ),
        chats: cur.chats.map((c) => (c.id === activeChat.id ? { ...c, lastMessageAt: now } : c)),
        messages: {
          ...cur.messages,
          [activeChat.id]: [
            ...(cur.messages[activeChat.id] || []),
            {
              ...base,
              senderId: identity.id,
              senderName: identity.displayName,
              senderColor: identity.avatarColor,
              status: sentStatus,
              proof: sealed.proof,
            },
          ],
        },
        seenEnvelopeIds: [...cur.seenEnvelopeIds.slice(-2000), sealed.envelope.id],
      };
      stateRef.current = nextState;
      setState(nextState);

      routeEnvelope(sealed.proof, dmTopic, localOnly, payload.asset);
      if (!localOnly) void cloudDeliver(liveContact, sealed.envelope.id, sealed.wirePacket);
      // Fast single retry in case recipient was mid-subscribe (deduped silently by receiver)
      if (!localOnly) window.setTimeout(() => {
        const latest = stateRef.current;
        const delivered = latest?.messages[activeChat.id]?.some(
          (m) => m.proof?.envelopeId === sealed.envelope.id && m.status === 'delivered'
        );
        if (!delivered && latest?.identity?.id === ownerId && !latest.settings.meshOnly) relayRef.current?.publish(dmTopic, sealed.wirePacket);
      }, 2500);
      return;
    }

    if (activeChat.kind === 'group' && activeChat.senderKey) {
      const sealed = sealGroupMessage({
        groupId: activeChat.id,
        senderKey: activeChat.senderKey,
        sender: identity,
        msgId,
        timestamp: now,
        text: payload.text,
        replyTo: payload.replyTo,
        media: payload.media,
        transport: path,
      });
      seenIdsRef.current.add(sealed.envelope.id);
      const nextState: GerehAppState = {
        ...cur,
        chats: cur.chats.map((c) =>
          c.id === activeChat.id ? { ...c, senderKey: sealed.nextSenderKey, lastMessageAt: now } : c
        ),
        messages: {
          ...cur.messages,
          [activeChat.id]: [
            ...(cur.messages[activeChat.id] || []),
            {
              ...base,
              senderId: identity.id,
              senderName: identity.displayName,
              senderColor: identity.avatarColor,
              status: sentStatus,
              proof: sealed.proof,
            },
          ],
        },
        seenEnvelopeIds: [...cur.seenEnvelopeIds.slice(-2000), sealed.envelope.id],
      };
      stateRef.current = nextState;
      setState(nextState);
      routeEnvelope(sealed.proof, `${RELAY_PREFIX}/g/${sealed.envelope.mb}`, localOnly, payload.asset);
      return;
    }

    if (activeChat.kind === 'channel' && activeChat.channelId) {
      const isOwner = Boolean(activeChat.isOwner && activeChat.channelPrivKey && activeChat.channelPubKey
        && (activeChat.channelPubKey === OWNER_PUBKEYS[0] ? identity.ed25519Public === OWNER_PUBKEYS[0] : true));
      const isAdmin = Boolean(activeChat.adminIds?.includes(identity.id));
      const isOpen = activeChat.channelSettings?.onlyAdminsPost === false;
      if (!isOwner && !isAdmin && !isOpen) return;

      const signPub = isOwner ? activeChat.channelPubKey! : identity.ed25519Public;
      const signPriv = isOwner ? activeChat.channelPrivKey! : identity.ed25519Private;
      const senderLabel = isOwner && !isOpen ? activeChat.title : identity.displayName;

        const signed = signChannelPost({
        channelId: activeChat.channelId,
        channelPubKey: signPub,
        channelPrivKey: signPriv,
        msgId,
        timestamp: now,
          text: payload.text,
          senderName: senderLabel,
          replyTo: payload.replyTo,
          event: 'post',
          media: payload.media,
        transport: path,
      });
      seenIdsRef.current.add(signed.envelope.id);
      const nextState: GerehAppState = {
        ...cur,
        chats: cur.chats.map((c) => (c.id === activeChat.id ? { ...c, lastMessageAt: now } : c)),
        messages: {
          ...cur.messages,
          [activeChat.id]: [
            ...(cur.messages[activeChat.id] || []),
            {
              ...base,
              senderId: isOwner ? activeChat.channelId! : identity.id,
              senderName: senderLabel,
              status: sentStatus,
              views: isOwner ? 1 : undefined,
              proof: signed.proof,
            },
          ],
        },
        seenEnvelopeIds: [...cur.seenEnvelopeIds.slice(-2000), signed.envelope.id],
      };
      stateRef.current = nextState;
      setState(nextState);
      routeEnvelope(signed.proof, `${RELAY_PREFIX}/ch/${signed.envelope.mb}`, localOnly, payload.asset);
      if (!localOnly) {
        const { url } = resolveCloud(cur.settings || { cloudUrl: '', vapidKey: '' });
        if (url) void cloudPublishChannelMessage(url, identity, activeChat.channelId, signed.envelope.id, signed.wirePacket);
      }
    }
  };

  // Deterministic local maintenance; no AI provider or network is required.
  useEffect(() => {
    agentRef.current?.stop();
    agentRef.current = null;
    if (!meshIdentityId || locked || !state?.identity) return;
    const agent = new PasargadAgent({
      enabled: true,
      autoSyncMirrors: false,
      autoRetryOutbox: false,
      autoDrainInbox: true,
      autoPruneCache: true,
      intervalMs: 45_000,
    }, {
      getState: () => stateRef.current,
      isOnline: () => navigator.onLine,
      checkRelayHealth: () => Boolean(relayRef.current?.getSnapshot().connected),
      drainInbox: () => drainInbox(false),
      syncMirrorSource: async () => {},
      retryQueuedMessage: () => false,
      pruneMeshExpired: async () => {
        const storage = meshRef.current?.storage;
        if (!storage) return 0;
        const rows = await storage.list();
        const expired = rows.filter((row) => !row.keep && row.expiresAt <= Date.now());
        await Promise.all(expired.map((row) => storage.delete(row.id)));
        return expired.length;
      },
      onProposals: () => {},
      onLog: () => {},
    });
    agentRef.current = agent;
    agent.start();
    return () => {
      agent.stop();
      if (agentRef.current === agent) agentRef.current = null;
    };
  }, [drainInbox, locked, meshIdentityId, state?.identity]);

  const toggleReaction = (chatId: string, msgId: string, emoji: string) => {
    const cur = stateRef.current;
    const chat = cur?.chats.find((item) => item.id === chatId);
    const target = cur?.messages[chatId]?.find((item) => item.id === msgId);
    if (!cur?.identity || !chat || !target) return;
    const identity = cur.identity;
    const remove = (target.reactions?.[emoji] || []).includes(identity.id);
    let next: GerehAppState = {
      ...cur,
      messages: { ...cur.messages, [chatId]: setReaction(cur.messages[chatId] || [], msgId, emoji, identity.id, remove) },
    };
    const commitReaction = () => {
      stateRef.current = next;
      setState(next);
    };
    const localOnly = Boolean(cur.settings.meshOnly || !cur.transport.online || !navigator.onLine);
    const transport = localOnly ? 'mesh' as const : 'relay' as const;

    // Private and group chats: the other side gets the like too.
    const contact = chat.kind === 'direct' ? cur.contacts.find((c) => c.id === chat.contactId) : undefined;
    if (contact && !target.isSystem) {
      const sealed = sealDirectMessage({
        sender: identity, recipientX25519Pub: contact.x25519Public, ratchet: contact.ratchet,
        msgId: reactionMsgId(msgId, remove), timestamp: Date.now(), text: emoji, transport,
      });
      seenIdsRef.current.add(sealed.envelope.id);
      next = {
        ...next,
        contacts: next.contacts.map((c) => (c.id === contact.id ? { ...c, ratchet: sealed.nextRatchet } : c)),
        seenEnvelopeIds: [...next.seenEnvelopeIds.slice(-2000), sealed.envelope.id],
      };
      commitReaction();
      routeEnvelope(sealed.proof, `${RELAY_PREFIX}/dm/${contact.mailboxTag}`, localOnly);
      const { url } = resolveCloud(cur.settings);
      if (!localOnly && url) void cloudStoreEnvelope(url, contact.ed25519Public, sealed.envelope.id, sealed.wirePacket).catch(() => {});
      return;
    }
    if (chat.kind === 'group' && chat.senderKey && !target.isSystem) {
      const sealed = sealGroupMessage({
        groupId: chat.id, senderKey: chat.senderKey, sender: identity,
        msgId: reactionMsgId(msgId, remove), timestamp: Date.now(), text: emoji, transport,
      });
      seenIdsRef.current.add(sealed.envelope.id);
      next = {
        ...next,
        chats: next.chats.map((c) => (c.id === chat.id ? { ...c, senderKey: sealed.nextSenderKey } : c)),
        seenEnvelopeIds: [...next.seenEnvelopeIds.slice(-2000), sealed.envelope.id],
      };
      commitReaction();
      routeEnvelope(sealed.proof, `${RELAY_PREFIX}/g/${sealed.envelope.mb}`, localOnly);
      return;
    }
    commitReaction();
    // Telegram channels, bots, AI and saved messages keep the like on this device.
    if (chat.kind !== 'channel' || chat.connectChannelId || !chat.channelId) return;

    const isOwner = Boolean(chat.isOwner && chat.channelPrivKey && chat.channelPubKey
      && (chat.channelPubKey === OWNER_PUBKEYS[0] ? identity.ed25519Public === OWNER_PUBKEYS[0] : true));
    const signerPub = isOwner ? chat.channelPubKey! : identity.ed25519Public;
    const signerPriv = isOwner ? chat.channelPrivKey! : identity.ed25519Private;
    const signed = signChannelPost({
      channelId: chat.channelId!,
      channelPubKey: signerPub,
      channelPrivKey: signerPriv,
      msgId: `reaction-${bytesToHex(randomBytes(6))}`,
      timestamp: Date.now(),
      text: '',
      senderName: identity.displayName,
      event: 'reaction',
      reactionTargetId: msgId,
      reactionEmoji: emoji,
      reactionRemove: remove,
      transport: localOnly ? 'mesh' : 'relay',
    });
    seenIdsRef.current.add(signed.envelope.id);
    routeEnvelope(signed.proof, `${RELAY_PREFIX}/ch/${signed.envelope.mb}`, localOnly);
  };

  const createGroup = (params: {
    title: string;
    description: string;
    avatarColor: string;
    memberIds: string[];
    inviteApproval: boolean;
    avatarUrl?: string;
  }) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    const id = `grp-${bytesToHex(randomBytes(6))}`;
    const now = Date.now();
    const senderKey = createSenderKey(cur.identity.displayName, 1);
    const chat: Chat = {
      id,
      kind: 'group',
      title: params.title,
      description: params.description,
      avatarColor: params.avatarColor,
      avatarUrl: params.avatarUrl,
      senderKey,
      members: [
        {
          id: cur.identity.id,
          displayName: cur.identity.displayName,
          handle: cur.identity.handle,
          avatarColor: cur.identity.avatarColor,
          avatarUrl: cur.identity.avatarUrl,
          ed25519Public: cur.identity.ed25519Public,
          x25519Public: cur.identity.x25519Public,
          role: 'owner',
          joinedAt: now,
        },
        ...cur.contacts
          .filter((c) => params.memberIds.includes(c.id))
          .map((c) => ({
            id: c.id,
            displayName: c.displayName,
            handle: c.handle,
            avatarColor: c.avatarColor,
            avatarUrl: c.avatarUrl,
            ed25519Public: c.ed25519Public,
            x25519Public: c.x25519Public,
            role: 'member' as const,
            joinedAt: now,
          })),
      ],
      inviteApproval: params.inviteApproval,
      isOwner: true,
      unreadCount: 0,
      lastMessageAt: now,
    };
    setState((prev) =>
      prev ? { ...prev, chats: [chat, ...prev.chats], messages: { ...prev.messages, [id]: [] } } : prev
    );
    setCreateMode(null);
    selectChat(id);
    notify(`گروه «${params.title}» ساخته شد.`);
  };

  const createChannel = (params: {
    title: string;
    handle: string;
    description: string;
    avatarColor: string;
    avatarUrl?: string;
    channelRole: 'announcement' | 'archive' | 'broadcast';
  }) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    const keys = createChannelKeyPair();
    const now = Date.now();
    const isOpen = params.channelRole === 'broadcast';
    const chat: Chat = {
      id: keys.channelId,
      kind: 'channel',
      title: params.title,
      channelHandle: params.handle || undefined,
      description: params.description,
      avatarColor: params.avatarColor,
      avatarUrl: params.avatarUrl,
      channelId: keys.channelId,
      channelPubKey: keys.publicKey,
      channelPrivKey: keys.privateKey,
      isOwner: true,
      channelRole: params.channelRole,
      channelSettings: {
        onlyAdminsPost: !isOpen,
        slowModeSeconds: 0,
        commentsEnabled: isOpen,
        signatureEnabled: true,
        notifySubscribers: true,
        publicDirectory: true,
      },
      adminIds: [],
      estimatedSubscribers: 1,
      unreadCount: 0,
      lastMessageAt: now,
    };
    setState((prev) =>
      prev ? { ...prev, chats: [chat, ...prev.chats], messages: { ...prev.messages, [chat.id]: [] } } : prev
    );
    setCreateMode(null);
    selectChat(chat.id);
    notify(`کانال «${params.title}» ساخته شد.`);
  };

  const joinGroupInvite = (invite: GroupInvitePayload) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    const existingChat = cur.chats.find((c) => c.id === invite.groupId);
    if (existingChat) {
      if (invite.avatarUrl || invite.title || invite.description) {
        const nextState = { ...cur, chats: cur.chats.map((c) => c.id === invite.groupId ? {
          ...c,
          title: invite.title || c.title,
          description: invite.description ?? c.description,
          avatarColor: invite.avatarColor || c.avatarColor,
          avatarUrl: invite.avatarUrl || c.avatarUrl,
        } : c) };
        stateRef.current = nextState;
        setState(nextState);
      }
      return selectChat(invite.groupId);
    }
    const me = cur.identity;
    const members = invite.members.some((m) => m.id === me.id)
      ? invite.members
      : [
          ...invite.members,
          {
            id: me.id,
            displayName: me.displayName,
            handle: me.handle,
            avatarColor: me.avatarColor,
            avatarUrl: me.avatarUrl,
            ed25519Public: me.ed25519Public,
            x25519Public: me.x25519Public,
            role: 'member' as const,
            joinedAt: Date.now(),
          },
        ];
    const chat: Chat = {
      id: invite.groupId,
      kind: 'group',
      title: invite.title,
      description: invite.description,
      avatarColor: invite.avatarColor || pickAvatarColor(invite.groupId),
      avatarUrl: invite.avatarUrl,
      senderKey: invite.senderKey,
      members,
      inviteApproval: invite.inviteApproval,
      isOwner: false,
      unreadCount: 0,
      lastMessageAt: Date.now(),
    };
    setState((prev) =>
      prev ? { ...prev, chats: [chat, ...prev.chats], messages: { ...prev.messages, [chat.id]: [] } } : prev
    );
    setAddContactOpen(false);
    selectChat(chat.id);
    notify(`به گروه «${invite.title}» پیوستید.`);
    window.setTimeout(() => syncRelay(false), 150);
  };

  const joinChannelInvite = (invite: ChannelInvitePayload) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    const existingChat = cur.chats.find((c) => c.id === invite.channelId);
    if (existingChat) {
      if (invite.avatarUrl || invite.title || invite.description) {
        const nextState = { ...cur, chats: cur.chats.map((c) => c.id === invite.channelId ? {
          ...c,
          title: invite.title || c.title,
          description: invite.description ?? c.description,
          avatarColor: invite.avatarColor || c.avatarColor,
          avatarUrl: invite.avatarUrl || c.avatarUrl,
        } : c) };
        stateRef.current = nextState;
        setState(nextState);
      }
      return selectChat(invite.channelId);
    }
    const allowMemberPosts = Boolean(invite.allowMemberPosts || invite.channelRole === 'broadcast');
    const chat: Chat = {
      id: invite.channelId,
      kind: 'channel',
      title: invite.title,
      channelHandle: invite.channelHandle,
      description: invite.description,
      avatarColor: invite.avatarColor || pickAvatarColor(invite.channelId),
      avatarUrl: invite.avatarUrl,
      channelId: invite.channelId,
      channelPubKey: invite.channelPubKey,
      isOwner: false,
      channelRole: allowMemberPosts ? 'broadcast' : 'announcement',
      channelSettings: {
        onlyAdminsPost: !allowMemberPosts,
        slowModeSeconds: 0,
        commentsEnabled: allowMemberPosts,
        signatureEnabled: true,
        notifySubscribers: true,
        publicDirectory: true,
      },
      estimatedSubscribers: invite.estimatedSubscribers || 1,
      isSubscribed: false,
      unreadCount: 0,
      lastMessageAt: Date.now(),
    };
    setState((prev) => {
      if (!prev) return prev;
      const removedChatIds = (prev.removedChatIds || []).filter((id) => id !== chat.id);
      return {
        ...prev,
        chats: [chat, ...prev.chats],
        messages: { ...prev.messages, [chat.id]: [] },
        removedChatIds,
      };
    });
    setAddContactOpen(false);
    selectChat(chat.id);
    notify(`کانال «${invite.title}» باز شد؛ برای عضویت دکمهٔ «مشترک شدن در کانال» را بزنید.`);
    window.setTimeout(() => syncRelay(false), 150);
  };

  const joinByPayload = async (raw: string) => {
    const token = extractInviteToken(raw);
    if (!token) {
      notify('لینک دعوت معتبر نیست.');
      return;
    }
    let payload: string | null = null;
    if (token.kind === 'short') {
      notify('در حال دریافت اطلاعات دعوت…');
      payload = await resolveShortCode(token.code);
      if (!payload) {
        notify('این کد کوتاه پیدا نشد.');
        return;
      }
    } else {
      payload = token.payload;
    }
    const group = decodeGroupInvite(payload);
    if (group) return joinGroupInvite(group);
    const channel = decodeChannelInvite(payload);
    if (channel) return joinChannelInvite(channel);
    const card = decodeContactCard(payload);
    if (card) return addContactCard(card, false);
    notify('لینک دعوت معتبر نیست.');
  };

  const shareInvite = (chatId: string, contactIds: string[]) => {
    const cur = stateRef.current;
    const target = cur?.chats.find((c) => c.id === chatId);
    const me = cur?.identity;
    if (!cur || !me || !target) return;
    const meta = buildChatInvite(target);
    if (!meta) return;

    publishShortLink(meta.code, meta.payload);
    const inviteText =
      target.kind === 'group'
        ? `دعوت به گروه «${target.title}»\n${meta.linkUrl}`
        : `دعوت به کانال «${target.title}»\n${meta.linkUrl}`;

    let chats = [...cur.chats];
    let contacts = [...cur.contacts];
    const messages = { ...cur.messages };
    const seen = [...cur.seenEnvelopeIds];
    const now = Date.now();

    contactIds.forEach((contactId) => {
      const contact = contacts.find((c) => c.id === contactId);
      if (!contact) return;
      const dmId = `dm-${contactId}`;
      if (!chats.some((c) => c.id === dmId)) {
        chats = [
          {
            id: dmId,
            kind: 'direct',
            title: contact.displayName,
            subtitle: contact.handle,
            avatarColor: contact.avatarColor,
            avatarUrl: contact.avatarUrl,
            contactId,
            unreadCount: 0,
            lastMessageAt: now,
          },
          ...chats,
        ];
      }

      const sealed = sealDirectMessage({
        sender: me,
        recipientX25519Pub: contact.x25519Public,
        ratchet: contact.ratchet,
        msgId: `msg-${bytesToHex(randomBytes(6))}`,
        timestamp: now,
        text: inviteText,
        transport: 'relay',
      });
      contacts = contacts.map((c) => (c.id === contactId ? { ...c, ratchet: sealed.nextRatchet } : c));
      seen.push(sealed.envelope.id);
      seenIdsRef.current.add(sealed.envelope.id);
      routeEnvelope(sealed.proof, `${RELAY_PREFIX}/dm/${contact.mailboxTag}`, Boolean(cur.settings.meshOnly || !navigator.onLine));
      if (!cur.settings.meshOnly && navigator.onLine) void cloudDeliver(contact, sealed.envelope.id, sealed.wirePacket);

      messages[dmId] = [
        ...(messages[dmId] || []),
        {
          id: `share-${now}-${contactId}`,
          chatId: dmId,
          senderId: me.id,
          senderName: me.displayName,
          senderColor: me.avatarColor,
          outgoing: true,
          text: inviteText,
          timestamp: now,
          status: 'relayed',
          transport: 'relay',
          proof: sealed.proof,
          invite: {
            kind: target.kind === 'group' ? 'group' : 'channel',
            title: target.title,
            subtitle: target.subtitle || '',
            membersLabel:
              target.kind === 'group'
                ? `${toFaDigits(target.members?.length || 1)} عضو`
                : `${toFaDigits(target.estimatedSubscribers || 1)} مشترک`,
            avatarColor: target.avatarColor,
            payload: meta.payload,
            inviterName: me.displayName,
          },
        },
      ];
      chats = chats.map((c) => (c.id === dmId ? { ...c, lastMessageAt: now } : c));
    });

    setState((prev) => (prev ? { ...prev, chats, contacts, messages, seenEnvelopeIds: seen.slice(-2000) } : prev));
    notify(`لینک کوتاه دعوت برای ${toFaDigits(contactIds.length)} مخاطب ارسال شد.`);
  };

  const updateSettings = (patch: Partial<AppSettings>) =>
    setState((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev));

  const savePhoneBook = (entries: { name: string; phone: string }[]) =>
    setState((prev) => {
      if (!prev) return prev;
      const existing = new Set(prev.phoneBook.map((p) => `${p.phone}|${p.name}`));
      const additions = entries
        .filter((e) => !existing.has(`${e.phone}|${e.name}`))
        .map((entry, i) => ({
          id: `pb-${Date.now()}-${i}`,
          name: entry.name,
          phone: entry.phone,
          source: 'device' as const,
        }));
      return { ...prev, phoneBook: [...prev.phoneBook, ...additions] };
    });

  const joinNearbyRoom = (code: string) => {
    const clean = code.replace(/\D/g, '').slice(0, 6);
    if (clean.length < 4) return;
    updateSettings({ nearbyDiscovery: true, nearbyRoomCode: clean });
    const cur = stateRef.current;
    if (cur?.identity) {
      relayRef.current?.publish(
        `${RELAY_PREFIX}/nearby/${clean}`,
        `GEREH-NEARBY:${JSON.stringify({ card: { ...identityToCard(cur.identity), avatarUrl: undefined }, at: Date.now() })}`
      );
      busRef.current?.announcePresence(identityToCard(cur.identity), cur.identity.mailboxTag);
    }
    notify(`به اتاق ${toFaDigits(clean)} پیوستید.`);
  };

  const switchToSecondDeviceHere = () => {
    enableIsolatedDeviceTab();
    setIsolatedMode(true);
    setDupDetected(false);
    passcodeRef.current = undefined;
    const n = String(Math.floor(1000 + Math.random() * 9000));
    const initial = buildInitialState(generateIdentity(`مهمان ${n}`), { isGuest: true });
    seenIdsRef.current = new Set(initial.seenEnvelopeIds);
    stateRef.current = initial;
    setState(initial);
    setActiveChatId(initial.chats[0]?.id || null);
    setAddContactTab('nearby');
    setAddContactOpen(true);
  };

  const cyrusBlock = useCallback((pub: string, blocked: boolean) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(pub)) return;
    setState((prev) => prev ? { ...prev, blocked: blocked
      ? [...new Set([...(prev.blocked || []), pub])]
      : (prev.blocked || []).filter((key) => key !== pub) } : prev);
  }, []);
  const cyrusReport = useCallback((target: { author: string; postId: string }, reason: string) => {
    const cur = stateRef.current;
    if (!cur?.identity) throw new Error('هویت در دسترس نیست.');
    if (!netRef.current?.report(cur.identity, target, reason)) {
      throw new Error('برای ارسال گزارش، اتصال به رله‌ها لازم است. کمی بعد دوباره تلاش کنید.');
    }
  }, []);
  const cyrusModerate = useCallback((kind: ModerationKind, params: {
    author?: string;
    target?: { author: string; postId: string };
    reason?: string;
  }) => {
    const cur = stateRef.current;
    if (!cur?.identity || !isOwner(cur.identity, cur)) throw new Error('فقط مالک برنامه اجازهٔ این کار را دارد.');
    const event = signModeration(cur.identity, kind, params);
    if (!netRef.current?.publishModeration(event)) throw new Error('انتشار در رله‌ها ممکن نشد. اتصال را بررسی کنید.');
    setState((prev) => prev ? { ...prev, moderation: applyModeration(prev.moderation, event) } : prev);
  }, []);
  const dismissReport = useCallback((sig: string) => setCyrusReports((prev) => prev.filter((r) => r.sig !== sig)), []);

  // One local chat per platform bot, kept inside the encrypted vault like other chats.
  const removedChatCount = state?.removedChatIds?.length || 0;
  useEffect(() => {
    const current = stateRef.current;
    if (!current?.identity || locked) return;
    const next = ensureAiChat(ensureBotChats(current));
    if (next !== current) {
      stateRef.current = next;
      setState(next);
    }
  }, [locked, state?.identity?.id, chatsCount, removedChatCount]);

  // Direct getUpdates polling; no bridge server and no shared cross-platform chat.
  useEffect(() => {
    if (!state?.identity || locked || !browserOnline) return;
    let cancelled = false;
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const offsets = readBotOffsets();
        for (const meta of BOT_PLATFORMS) {
          if (cancelled || !navigator.onLine) break;
          const current = stateRef.current;
          if (!current) break;
          const config = resolveBotConfig(current.settings, meta.id);
          if (!config.token) continue;
          const result = await fetchBotUpdates(current.settings, meta.id, offsets[meta.id] || 0);
          if (cancelled) return;
          if (!result.ok) continue;
          // Show everything that reaches the bot: a mistyped Chat ID used to hide every message.
          if (result.lastChatId) rememberBotChat(meta.id, result.lastChatId);
          const updates = result.updates;
          const incoming: ChatMessage[] = [];
          for (const update of updates) {
            const media = update.media ? await downloadBotMedia(current.settings, meta.id, update.media).catch(() => null) : null;
            incoming.push(botIncomingMessage(meta.id, update, media));
          }
          const latest = stateRef.current;
          if (latest) {
            const appended = appendBotMessages(latest, meta.id, incoming);
            const next = activeChatIdRef.current === botChatId(meta.id) ? markBotChatRead(appended, meta.id) : appended;
            if (next !== latest) {
              stateRef.current = next;
              setState(next);
            }
          }
          if (result.nextOffset) {
            offsets[meta.id] = result.nextOffset;
            writeBotOffsets(offsets);
          }
          const settings = current.settings;
          if (settings.aiBotAutoReply && settings.aiApiKey) {
            for (const update of updates.filter((u) => u.text && u.chatId && u.timestamp > Date.now() - 10 * 60_000).slice(-3)) {
              const reply = await askAi(settings, buildAutoReply(update.text, update.senderName));
              if (!reply.ok || !reply.text) break;
              const sent = await sendBotMessage(settings, meta.id, reply.text, update.chatId);
              const now = stateRef.current;
              if (sent.ok && now) {
                const next = appendBotOutgoing(now, meta.id, botOutgoingMessage(meta.id, `🤖 ${reply.text}`));
                stateRef.current = next;
                setState(next);
              }
            }
          }
        }
      } finally {
        inFlight = false;
      }
    };
    botPollRef.current = () => void poll();
    void poll();
    const timer = window.setInterval(() => void poll(), 20_000);
    return () => { cancelled = true; botPollRef.current = () => {}; window.clearInterval(timer); };
  }, [browserOnline, locked, state?.identity?.id, state?.settings?.botConfigs, state?.settings?.botToken]);

  useEffect(() => {
    if (section !== 'cyrus' || !state?.identity || !navigator.onLine) return;
    const { url } = resolveCloud(state.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) return;
    let cancelled = false;
    void cloudListReels(url, 50).then((records) => {
      if (!cancelled && records.length) setCyrusRecords((prev) => mergeCyrusRecords(prev, records));
    });
    return () => { cancelled = true; };
  }, [section, relayStatus.connected, state?.settings?.cloudUrl]);

  // Pull channel packets missed while MQTT was unavailable. Each packet is still
  // verified by ingest/verifyChannelPost before it can enter the local state.
  const subscribedChannelIdsKey = useMemo(() => {
    if (!state?.chats) return '';
    return state.chats
      .filter((chat) => chat.kind === 'channel' && chat.channelId)
      .map((chat) => chat.channelId!)
      .sort()
      .join('|');
  }, [state?.chats]);

  useEffect(() => {
    if (!state?.identity?.id || !navigator.onLine || locked || !subscribedChannelIdsKey) return;
    const channelIds = subscribedChannelIdsKey.split('|').filter(Boolean);
    const { url } = resolveCloud(stateRef.current?.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) return;
    let cancelled = false;
    const sync = async () => {
      for (const channelId of channelIds) {
        if (cancelled) return;
        const messages = await cloudListChannelMessages(url, channelId, 100);
        if (cancelled) return;
        for (const message of [...messages].reverse()) ingest(message.wire, 'relay'); // oldest first
      }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), 45_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [ingest, locked, state?.identity?.id, subscribedChannelIdsKey, state?.settings?.cloudUrl]);

  const closeRouteLog = useCallback(() => setRouteLogOpen(false), []);
  const closeSecurity = useCallback(() => setSecurityOpen(false), []);
  const closeDiag = useCallback(() => setDiagOpen(false), []);
  const closeMesh = useCallback(() => {
    setMeshOpen(false);
    if (window.location.hash.startsWith('#mesh=')) {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState({ pasargadGuard: false }, '', url);
    }
  }, []);

  const identity = state?.identity;
  if (locked) return <LockScreen onUnlock={unlock} onWipe={wipeAll} />;
  if (!state || !identity) return <Onboarding isolatedMode={isolatedMode} onComplete={completeOnboarding} />;

  const myInvite = buildContactInvite(identity);
  const myShortCode = myInvite.code;
  const myCompactCard = myInvite.payload;
  const myShortLink = myInvite.linkUrl;
  const connectedMesh = meshStatus.peers.filter((peer) => peer.state === 'connected').length;
  const displayTransport = { ...state.transport, online: state.transport.online && browserOnline && !state.settings.meshOnly };
  const refreshConnectChannel = async (connectId: string): Promise<number> => {
    const current = stateRef.current;
    if (!current?.identity) return 0;
    const { url } = resolveCloud(current.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) {
      notify('آدرس رلهٔ Connect تنظیم نشده است.');
      return 0;
    }
    const [version, refreshed] = await Promise.all([
      detectConnectWorkerVersion(url),
      connectRefreshChannel(url, current.identity, connectId),
    ]);
    const { posts, subscribers, title, avatarUrl: rawAvatar, route } = refreshed;
    const cached = readConnectSnapshot();
    const known: ConnectChannel[] = cached?.channels?.length ? cached.channels : channelsFromState(current);
    const found = known.find((item) => item.id === connectId);
    const username = found?.username || connectId.replace(/^tg_/i, '');
    const avatars = resolveChannelAvatars(url, { username, avatarUrl: rawAvatar || found?.avatarUrl }, version);
    const channel: ConnectChannel = {
      ...(found || { id: connectId, username, title: `@${username}`, status: 'active' as const, postCount: posts.length }),
      title: title && title !== `@${username}` ? title : (found?.title || `@${username}`),
      avatarUrl: avatars.avatarUrl,
      fallbackAvatarUrl: avatars.fallbackAvatarUrl,
      subscribers: subscribers ?? found?.subscribers,
      route: route ?? found?.route,
      postCount: posts.length,
    };
    const merged = mergeConnectPosts(current, channel, posts);
    stateRef.current = merged.state;
    setState(merged.state);
    const cache = cached || { channels: known, posts: {} };
    writeConnectSnapshot(cache.channels, { ...cache.posts, [connectId]: posts });
    void hydrateAvatars([channel]);
    notify(merged.added ? `${toFaDigits(merged.added)} پست تازه وارد شد.` : 'پست تازهای نبود؛ کانال بهروز است.');
    return merged.added;
  };

  const closeChat = () => {
    handleBack();
  };

  const openBotChat = (platform: BotPlatform) => {
    setSettingsOpen(false);
    setSection('chats');
    setActiveChatId(botChatId(platform));
    setMobileShowChat(true);
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState({ pasargadGuard: false }, '', url);
  };

  const subscribePersonalConnectChannel = useCallback((channelId: string) => {
    const cleanId = channelId.trim();
    if (!cleanId) return;
    setState((prev) => {
      if (!prev) return prev;
      const existing = Array.isArray(prev.settings.subscribedConnectChannels)
        ? prev.settings.subscribedConnectChannels
        : prev.chats.map((c) => c.connectChannelId).filter((id): id is string => Boolean(id));
      const nextSub = Array.from(new Set([...existing, cleanId]));
      const targetChatId = connectChatId(cleanId);
      const removedChatIds = (prev.removedChatIds || []).filter((id) => id !== targetChatId);
      const next = {
        ...prev,
        removedChatIds,
        settings: { ...prev.settings, subscribedConnectChannels: nextSub },
      };
      stateRef.current = next;
      return next;
    });
  }, []);

  const handleDeleteContact = useCallback((contactId: string) => {
    const dmChatId = `dm-${contactId}`;
    setState((prev) => {
      if (!prev) return prev;
      const targetContact = prev.contacts.find((c) => c.id === contactId);
      const messages = { ...prev.messages };
      delete messages[dmChatId];
      const removedChatIds = Array.from(new Set([...(prev.removedChatIds || []), dmChatId]));
      const next = {
        ...prev,
        contacts: prev.contacts.filter((c) => c.id !== contactId),
        chats: prev.chats.filter((c) => c.id !== dmChatId && c.contactId !== contactId),
        messages,
        removedChatIds,
      };
      stateRef.current = next;
      if (targetContact) notify(`مخاطب «${targetContact.displayName}» حذف شد.`);
      return next;
    });
    if (activeChatId === dmChatId) {
      setActiveChatId(null);
      setMobileShowChat(false);
    }
  }, [activeChatId, notify]);

  const handleToggleSubscribeChannel = useCallback((chatId: string, subscribe: boolean) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    const chat = cur.chats.find((c) => c.id === chatId);
    if (!chat || chat.kind !== 'channel') return;
    const channelId = chat.channelId || chat.id;
    const myPub = cur.identity.ed25519Public;
    // Optimistically update local subscription state & deduplicated key set
    setState((prev) => {
      if (!prev) return prev;
      const chats = prev.chats.map((c) => {
        if (c.id !== chatId) return c;
        const keys = new Set(c.subscriberKeys || []);
        if (subscribe) keys.add(myPub);
        else keys.delete(myPub);
        return {
          ...c,
          isSubscribed: subscribe,
          subscriberKeys: [...keys],
          estimatedSubscribers: Math.max(keys.size, subscribe ? 1 : 0),
        };
      });
      const next = { ...prev, chats };
      stateRef.current = next;
      return next;
    });
    const signed = signChannelSubscription(cur.identity, channelId, subscribe);
    relayRef.current?.publish(`gereh/v2/chsub/${channelId}/${myPub}`, JSON.stringify(signed), true);
    void submitChannelSubscriptionRemote(cur.identity, channelId, subscribe).then((res) => {
      if (res.ok && typeof res.count === 'number') {
        setState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            chats: prev.chats.map((c) => (c.id === chatId ? { ...c, estimatedSubscribers: res.count } : c)),
          };
        });
      }
    });
    notify(subscribe ? `در کانال «${chat.title}» مشترک شدید.` : `اشتراک کانال «${chat.title}» لغو شد.`);
  }, [notify]);

  const handleDeleteChat = useCallback((cid: string) => {
    const cur = stateRef.current;
    const target = cur?.chats.find((c) => c.id === cid);
    if (PROTECTED_CHAT_IDS.includes(cid) || isProtectedChat(target)) {
      notify('کانال‌های رسمی ایران، دستیار هوشمند و چت ربات‌ها ابزارهای اصلی برنامه هستند و قابل حذف نیستند.');
      return;
    }
    if (target && target.kind === 'channel' && !target.isOwner && !target.connectChannelId && target.isSubscribed !== false && cur?.identity) {
      const channelId = target.channelId || target.id;
      const myPub = cur.identity.ed25519Public;
      const signed = signChannelSubscription(cur.identity, channelId, false);
      relayRef.current?.publish(`gereh/v2/chsub/${channelId}/${myPub}`, JSON.stringify(signed), true);
      void submitChannelSubscriptionRemote(cur.identity, channelId, false);
    }
    let nextActiveId: string | null = null;
    setState((prev) => {
      if (!prev) return prev;
      const messages = { ...prev.messages };
      delete messages[cid];
      const remainingChats = prev.chats.filter((c) => c.id !== cid);
      nextActiveId = remainingChats[0]?.id || null;
      const removedChatIds = Array.from(new Set([...(prev.removedChatIds || []), cid]));
      const next = { ...prev, chats: remainingChats, messages, removedChatIds };
      stateRef.current = next;
      return next;
    });
    setActiveChatId((current) => (current === cid ? nextActiveId : current));
    setMobileShowChat(false);
    if (target?.kind === 'channel') {
      notify(target.isOwner ? `کانال «${target.title}» حذف شد.` : `از کانال «${target.title}» خارج شدید.`);
    } else if (target?.kind === 'group') {
      notify(target.isOwner ? `گروه «${target.title}» حذف شد.` : `از گروه «${target.title}» خارج شدید.`);
    } else {
      notify('گفتگو از فهرست پیام‌ها حذف شد.');
    }
  }, [notify]);

  // Refresh real subscriber count from persistent relay when opening a channel
  useEffect(() => {
    if (!activeChatId || !browserOnline) return;
    const chat = stateRef.current?.chats.find((c) => c.id === activeChatId);
    if (!chat || chat.kind !== 'channel' || chat.connectChannelId) return;
    const channelId = chat.channelId || chat.id;
    let cancelled = false;
    void fetchChannelSubscribers(channelId).then((data) => {
      if (cancelled || !data) return;
      setState((prev) => {
        if (!prev) return prev;
        let changed = false;
        const chats = prev.chats.map((c) => {
          if (c.id !== activeChatId) return c;
          const nextCount = Math.max(data.count, c.subscriberKeys?.length || 0);
          if (c.estimatedSubscribers === nextCount) return c;
          changed = true;
          return { ...c, estimatedSubscribers: nextCount };
        });
        return changed ? { ...prev, chats } : prev;
      });
    });
    return () => { cancelled = true; };
  }, [activeChatId, browserOnline]);

  const addTelegramChannelFromRoutes = async (username: string) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    const { url } = resolveCloud(cur.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) {
      notify('رلهٔ Connect تنظیم نشده است.');
      return;
    }
    try {
      const added = await connectAddChannel(url, cur.identity, username);
      const addedId = added?.channel?.id || `tg_${username.trim().replace(/^@/, '').toLowerCase()}`;
      subscribePersonalConnectChannel(addedId);
      const snapshot = await connectListSnapshot(url);
      applyConnectSnapshot(snapshot.channels, snapshot.posts, [addedId]);
      navigate('chats');
      notify(`کانال @${username} فقط برای شما به گفتگوها اضافه شد.`);
    } catch (e) {
      notify((e as Error).message || 'افزودن کانال انجام نشد.');
    }
  };

  const navigate = (target: 'chats' | 'cyrus' | 'connect' | 'routes' | 'studio') => {
    setSection(target);
    if (target !== 'chats') setMobileShowChat(false);
    setContactsOpen(false);
    setSettingsOpen(false);
    if (target === 'chats') { setMobileShowChat(false); setCyrusTarget(undefined); }
    const url = new URL(window.location.href);
    url.hash = target === 'cyrus' ? 'cyrus' : target === 'connect' ? 'connect' : target === 'routes' ? 'routes' : target === 'studio' ? 'studio' : '';
    window.history.replaceState({ pasargadGuard: false }, '', url);
  };
  const updateCyrus = (patch: Partial<CyrusSettings>) => setState((prev) => prev ? { ...prev, cyrus: { ...(prev.cyrus || EMPTY_CYRUS), ...patch } } : prev);
  const publishCyrus = async (item: MeshItem) => {
    if (!mesh) throw new Error('فضای رسانه هنوز آماده نیست.');
    await mesh.publish(item);
    const record = await readCyrusRecord(item);
    if (!record) return;
    const me = stateRef.current?.identity?.ed25519Public;
    const myRecords = mergeCyrusRecords(
      me === record.issuer ? cyrusRecordsRef.current.filter((r) => r.issuer === record.issuer) : [], [record]);
    setCyrusRecords((prev) => mergeCyrusRecords(prev, [record]));
    netRef.current?.publishRecord(record, myRecords);
    if (record.event.type === 'post' && record.event.format === 'reel') {
      const post = record.event;
      netRef.current?.registerAsset(post.asset, post.mime);
      relayRef.current?.addSubscription(cyrusTopics.commentSub({ author: record.issuer, postId: post.id }));
      const cur = stateRef.current;
      const { url } = resolveCloud(cur?.settings || { cloudUrl: '', vapidKey: '' });
      if (cur?.identity && url && cur.settings.cloudUploadReels !== false && navigator.onLine) {
        const asset = await mesh.storage.get(post.asset.id).catch(() => undefined);
        if (asset) {
          const uploaded = await cloudUploadAsset(url, cur.identity, post.asset, asset, post.mime).catch(() => false);
          if (uploaded) await cloudPublishReel(url, cur.identity, record, item).catch(() => false);
        }
      }
    }
  };


  return (
    <div
      className="pas-shell"
      style={{ backgroundColor: 'var(--tg-bg)', color: 'var(--tg-text)' }}
      dir="rtl"
    >
      {appUpdate && <UpdateNotice update={appUpdate} onClose={closeUpdate} />}
      <header className={`pas-topbar ${mobileShowChat && section === 'chats' ? 'hidden md:flex' : 'flex'}`}>
        <button type="button" className="pas-brand-button" onClick={() => navigate('chats')}>
          <BrandLogo src={state.settings.artwork?.logo} size={41} />
          <span><strong>پاسارگاد</strong><small dir="ltr">PASARGAD</small></span>
        </button>
        <nav className="pas-desktop-nav" aria-label="بخش‌های پاسارگاد">
          <button type="button" className={section === 'chats' ? 'is-active' : ''} onClick={() => navigate('chats')}><MessageCircle size={17} /> گفتگوها</button>
              <button type="button" className={section === 'cyrus' ? 'is-active' : ''} onClick={() => navigate('cyrus')}><Film size={17} /> ایران‌ستاگرام</button>
              <button type="button" className={section === 'connect' ? 'is-active' : ''} onClick={() => navigate('connect')}><Radio size={17} /> Connect</button>
              <button type="button" className={section === 'routes' ? 'is-active' : ''} onClick={() => navigate('routes')}><Globe2 size={17} /> مسیرهای تلگرام</button>
              <button type="button" className={section === 'studio' ? 'is-active' : ''} onClick={() => navigate('studio')}><Clapperboard size={17} /> استودیو</button>
        </nav>
        <div className="pas-top-actions">
          <button type="button" className="pas-mesh-button" onClick={() => setRouteLogOpen(true)} aria-label="لاگ مسیر ارسال"><ScrollText size={16} /><span className="hidden sm:inline">لاگ مسیر</span></button>
          <button type="button" className="pas-mesh-button" onClick={() => setMeshOpen(true)} aria-label="شبکه مش"><Network size={17} /><span>شبکهٔ مش</span><i className={`pas-live-dot ${connectedMesh ? 'is-live' : ''}`} /></button>
          <button type="button" className="pas-me" aria-label="پروفایل و لینک دعوت" onClick={() => setIdentityOpen(true)}>{identity.avatarUrl ? <img src={identity.avatarUrl} alt="" /> : <span>{identity.displayName.slice(0, 1)}</span>}</button>
        </div>
      </header>
      {section === 'studio' ? <CreatorStudioPanel
        isAdmin={moderator}
        notify={notify}
        onOpenReels={() => navigate('cyrus')}
        onPublishToOfficialChannel={async ({ caption, blob, mimeType, fileName }) => {
          const official = state.chats.find((c) => c.id === 'ch-pasargad-official') || state.chats.find((c) => c.id === 'ch-pasargad-public');
          if (!official) throw new Error('کانال رسمی پیدا نشد.');
          const file = new File([blob], fileName, { type: mimeType });
          const reader = new FileReader();
          const dataUrl = await new Promise<string>((resolve, reject) => {
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('خواندن فایل خروجی ناموفق بود.'));
            reader.readAsDataURL(file);
          });
          const buf = await blob.arrayBuffer();
          const hashBuf = await crypto.subtle.digest('SHA-256', buf);
          const sha256Hex = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
          const chunkSize = 64 * 1024;
          const media: MediaAttachment = {
            kind: mimeType.startsWith('video/') ? 'file' : 'image',
            mediaSubtype: mimeType.startsWith('video/') ? 'video' : 'photo',
            name: fileName,
            mimeType,
            sizeBytes: blob.size,
            chunkCount: Math.max(1, Math.ceil(blob.size / chunkSize)),
            chunkSize,
            sha256Hex,
            dataUrl,
          };
          const msg: ChatMessage = {
            id: `studio-post-${Date.now()}`,
            chatId: official.id,
            senderId: identity.id,
            senderName: identity.displayName,
            outgoing: true,
            text: caption,
            media,
            timestamp: Date.now(),
            status: 'relayed',
            transport: 'relay',
          };
          setState((prev) => prev ? {
            ...prev,
            messages: { ...prev.messages, [official.id]: [...(prev.messages[official.id] || []), msg] },
            chats: prev.chats.map((c) => c.id === official.id ? { ...c, lastMessageAt: msg.timestamp } : c),
          } : prev);
          selectChat(official.id);
          navigate('chats');
        }}
      /> : section === 'routes' ? <TelegramRoutesPanel
        settings={state.settings}
        relayLive={relayStatus.connected}
        onAddTelegramChannel={(username) => { void addTelegramChannelFromRoutes(username); }}
        notify={notify}
      /> : section === 'connect' ? <ConnectPanel
        identity={identity}
        settings={state.settings}
        notify={notify}
        onSnapshot={applyConnectSnapshot}
        onChannelAdded={subscribePersonalConnectChannel}
        onAdded={() => navigate('chats')}
      /> : section === 'cyrus' ? (
        <CyrusHome
          identity={identity}
          library={state.cyrus || EMPTY_CYRUS}
          records={cyrusRecords}
          mesh={mesh}
          netRef={netRef}
          relayLive={relayStatus.connected}
          blocked={state.blocked || []}
          moderation={state.moderation}
          owner={moderator}
          onBlock={cyrusBlock}
          onReport={cyrusReport}
          onModerate={cyrusModerate}
          assetVersion={assetVersion}
          target={cyrusTarget}
          connected={connectedMesh}
          onLibrary={updateCyrus}
          onRecord={publishCyrus}
          onMesh={() => setMeshOpen(true)}
          notify={notify}
          chats={state.chats}
          contacts={state.contacts}
          messages={state.messages}
          unreadDmCount={state.chats.filter((c) => c.kind === 'direct' && !c.aiAssistant && !c.botPlatform).reduce((sum, c) => sum + (c.unreadCount || 0), 0)}
          onOpenChat={(chatId) => {
            selectChat(chatId);
            navigate('chats');
          }}
          onOpenMessenger={() => navigate('chats')}
          onSendDirectToChat={async (chatId, text) => {
            const cur = stateRef.current;
            const targetChat = cur?.chats.find((c) => c.id === chatId && c.kind === 'direct' && c.contactId);
            const liveContact = targetChat?.contactId ? cur?.contacts.find((c) => c.id === targetChat.contactId) : undefined;
            if (!cur?.identity || !targetChat || !liveContact) return false;
            const localOnly = Boolean(cur.settings.meshOnly || !cur.transport.online || !navigator.onLine);
            const path: TransportMode = localOnly ? 'mesh' : 'relay';
            const sentStatus = !localOnly && relayRef.current?.getSnapshot().connected ? 'relayed' as const : 'queued' as const;
            const msgId = `igdm-${bytesToHex(randomBytes(6))}`;
            const now = Date.now();
            const sealed = sealDirectMessage({
              sender: cur.identity,
              recipientX25519Pub: liveContact.x25519Public,
              ratchet: liveContact.ratchet,
              msgId,
              timestamp: now,
              text,
              transport: path,
            });
            seenIdsRef.current.add(sealed.envelope.id);
            const dmTopic = `${RELAY_PREFIX}/dm/${liveContact.mailboxTag}`;
            const nextState: GerehAppState = {
              ...cur,
              contacts: cur.contacts.map((c) => c.id === liveContact.id ? { ...c, ratchet: sealed.nextRatchet } : c),
              chats: cur.chats.map((c) => c.id === targetChat.id ? { ...c, lastMessageAt: now } : c),
              messages: {
                ...cur.messages,
                [targetChat.id]: [
                  ...(cur.messages[targetChat.id] || []),
                  {
                    id: msgId,
                    chatId: targetChat.id,
                    senderId: cur.identity.id,
                    senderName: cur.identity.displayName,
                    senderColor: cur.identity.avatarColor,
                    outgoing: true,
                    text,
                    timestamp: now,
                    status: sentStatus,
                    transport: path,
                    proof: sealed.proof,
                  },
                ],
              },
              seenEnvelopeIds: [...cur.seenEnvelopeIds.slice(-2000), sealed.envelope.id],
            };
            stateRef.current = nextState;
            setState(nextState);
            routeEnvelope(sealed.proof, dmTopic, localOnly);
            if (!localOnly) void cloudDeliver(liveContact, sealed.envelope.id, sealed.wirePacket);
            return true;
          }}
          onMessageAuthor={async (authorPubKey, initialText) => {
            const cur = stateRef.current;
            const contact = cur?.contacts.find((c) => c.ed25519Public === authorPubKey);
            const chat = contact ? cur?.chats.find((c) => c.kind === 'direct' && c.contactId === contact.id) : undefined;
            if (!cur?.identity || !contact || !chat) return false;
            if (!initialText?.trim()) {
              selectChat(chat.id);
              navigate('chats');
              return true;
            }
            const localOnly = Boolean(cur.settings.meshOnly || !cur.transport.online || !navigator.onLine);
            const path: TransportMode = localOnly ? 'mesh' : 'relay';
            const sentStatus = !localOnly && relayRef.current?.getSnapshot().connected ? 'relayed' as const : 'queued' as const;
            const msgId = `igst-${bytesToHex(randomBytes(6))}`;
            const now = Date.now();
            const sealed = sealDirectMessage({
              sender: cur.identity,
              recipientX25519Pub: contact.x25519Public,
              ratchet: contact.ratchet,
              msgId,
              timestamp: now,
              text: initialText,
              transport: path,
            });
            seenIdsRef.current.add(sealed.envelope.id);
            const dmTopic = `${RELAY_PREFIX}/dm/${contact.mailboxTag}`;
            const nextState: GerehAppState = {
              ...cur,
              contacts: cur.contacts.map((c) => c.id === contact.id ? { ...c, ratchet: sealed.nextRatchet } : c),
              chats: cur.chats.map((c) => c.id === chat.id ? { ...c, lastMessageAt: now } : c),
              messages: {
                ...cur.messages,
                [chat.id]: [
                  ...(cur.messages[chat.id] || []),
                  {
                    id: msgId,
                    chatId: chat.id,
                    senderId: cur.identity.id,
                    senderName: cur.identity.displayName,
                    senderColor: cur.identity.avatarColor,
                    outgoing: true,
                    text: initialText,
                    timestamp: now,
                    status: sentStatus,
                    transport: path,
                    proof: sealed.proof,
                  },
                ],
              },
              seenEnvelopeIds: [...cur.seenEnvelopeIds.slice(-2000), sealed.envelope.id],
            };
            stateRef.current = nextState;
            setState(nextState);
            routeEnvelope(sealed.proof, dmTopic, localOnly);
            if (!localOnly) void cloudDeliver(contact, sealed.envelope.id, sealed.wirePacket);
            return true;
          }}
        />
      ) : <div className={`pas-workspace ${mobileShowChat ? 'pas-list-hidden' : ''}`}>
      <div className={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full md:w-auto h-full shrink-0`}>
        <Sidebar
          chats={state.chats}
          contacts={state.contacts}
          messages={state.messages}
          activeChatId={activeChatId}
          transport={displayTransport}
          relayLive={relayStatus.connected}
          compact={state.settings.compactChats}
          duplicateTabDetected={dupDetected}
          isolatedMode={isolatedMode}
          onSelectChat={selectChat}
          onDeleteChat={handleDeleteChat}
          onOpenDrawer={() => setDrawerOpen(true)}
          onOpenAddContact={() => {
            setAddContactTab('code');
            setAddContactOpen(true);
          }}
          onOpenCreateGroup={() => setCreateMode('group')}
          onOpenCreateChannel={() => setCreateMode('channel')}
          onSwitchToSecondDevice={switchToSecondDeviceHere}
          onDismissDuplicateBanner={() => {
            dismissedDupRef.current = true;
            setDupDetected(false);
          }}
        />
      </div>

      {/* Telegram-style mobile bottom navigation */}
      </div>}
      {(!mobileShowChat || section === 'cyrus' || section === 'connect' || section === 'routes' || section === 'studio') && (
        <nav
          className="md:hidden fixed bottom-0 inset-x-0 z-30 flex items-center justify-around border-t backdrop-blur-sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--tg-bg) 94%, transparent)',
            borderColor: 'var(--tg-border)',
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          {[
            {
              id: 'chats',
              label: 'گفتگوها',
              active: section === 'chats' && !contactsOpen && !settingsOpen,
              icon: <MessageCircle size={21} strokeWidth={1.9} />,
              onClick: () => {
                navigate('chats');
              },
            },
            {
              id: 'contacts',
              label: 'مخاطبین',
              active: contactsOpen,
              icon: <Users size={21} strokeWidth={1.9} />,
              onClick: () => setContactsOpen(true),
            },
            {
              id: 'cyrus',
              label: 'ایران‌ستاگرام',
              active: section === 'cyrus' && !contactsOpen && !settingsOpen,
              icon: <Film size={21} strokeWidth={1.9} />,
              onClick: () => navigate('cyrus'),
            },
            {
              id: 'connect',
              label: 'Connect',
              active: section === 'connect' && !contactsOpen && !settingsOpen,
              icon: <Radio size={21} strokeWidth={1.9} />,
              onClick: () => navigate('connect'),
            },
            {
              id: 'routes',
              label: 'مسیر تلگرام',
              active: section === 'routes' && !contactsOpen && !settingsOpen,
              icon: <Globe2 size={21} strokeWidth={1.9} />,
              onClick: () => navigate('routes'),
            },
            {
              id: 'studio',
              label: 'استودیو',
              active: section === 'studio' && !contactsOpen && !settingsOpen,
              icon: <Clapperboard size={21} strokeWidth={1.9} />,
              onClick: () => navigate('studio'),
            },
            {
              id: 'settings',
              label: 'تنظیمات',
              active: settingsOpen,
              icon: <Settings size={21} strokeWidth={1.9} />,
              onClick: () => setSettingsOpen(true),
            },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="flex-1 flex flex-col items-center gap-0.5 py-2 cursor-pointer transition-colors"
              style={{ color: item.active ? 'var(--tg-accent)' : 'var(--tg-text-secondary)' }}
            >
              {item.icon}
              <span className="text-[10px] font-semibold">{item.label}</span>
            </button>
          ))}
        </nav>
      )}

      {section === 'chats' && <div className={`pas-chat-slot ${mobileShowChat ? '' : 'pas-chat-hidden'}`}>
      <div className={`${mobileShowChat ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 h-full`}>
        <ChatWindow
          identity={identity}
          chat={activeChat}
          contact={activeContact}
          messages={activeChat ? state.messages[activeChat.id] || [] : []}
          transport={displayTransport}
          relayLive={relayStatus.connected}
          meshConnected={connectedMesh > 0}
          onOpenMesh={() => setMeshOpen(true)}
          onDownloadLarge={(media) => { void downloadLarge(media); }}
          textSize={state.settings.textSize}
          isPeerTyping={aiBusy && Boolean(activeChat?.aiAssistant)}
          onBack={closeChat}
          onSendMessage={sendMessage}
          onRefreshChannel={refreshConnectChannel}
          onSubscribeChannel={(cid) => handleToggleSubscribeChannel(cid, true)}
          onDeleteMessage={(chatId, msgId) =>
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    messages: {
                      ...prev.messages,
                      [chatId]: (prev.messages[chatId] || []).filter((m) => m.id !== msgId),
                    },
                  }
                : prev
            )
          }
          onToggleReaction={toggleReaction}
          onOpenInfo={() => setInfoOpen((v) => !v)}
          onToggleMute={(cid) =>
            setState((prev) =>
              prev ? { ...prev, chats: prev.chats.map((c) => (c.id === cid ? { ...c, muted: !c.muted } : c)) } : prev
            )
          }
          onTogglePin={(cid) =>
            setState((prev) =>
              prev ? { ...prev, chats: prev.chats.map((c) => (c.id === cid ? { ...c, pinned: !c.pinned } : c)) } : prev
            )
          }
          onClearHistory={(cid) =>
            setState((prev) => (prev ? { ...prev, messages: { ...prev.messages, [cid]: [] } } : prev))
          }
          onDeleteChat={handleDeleteChat}
          onPreviewImage={(media, caption) => setLightbox({ media, caption })}
          onJoinInvite={(raw) => {
            void joinByPayload(raw);
          }}
          onNotify={notify}
        />

        <ChatInfoDrawer
          open={infoOpen}
          identity={identity}
          chat={activeChat}
          contact={activeContact}
          allContacts={state.contacts}
          onClose={() => setInfoOpen(false)}
          onDeleteContact={handleDeleteContact}
          onToggleSubscribeChannel={handleToggleSubscribeChannel}
          onToggleVerifyContact={(id) =>
            setState((prev) =>
              prev
                ? { ...prev, contacts: prev.contacts.map((c) => (c.id === id ? { ...c, verified: !c.verified } : c)) }
                : prev
            )
          }
          onToggleMute={(cid) =>
            setState((prev) =>
              prev ? { ...prev, chats: prev.chats.map((c) => (c.id === cid ? { ...c, muted: !c.muted } : c)) } : prev
            )
          }
          onAddMemberToGroup={(cid, contactId) =>
            setState((prev) => {
              if (!prev) return prev;
              const c = prev.contacts.find((x) => x.id === contactId);
              if (!c) return prev;
              return {
                ...prev,
                chats: prev.chats.map((ch) =>
                  ch.id === cid
                    ? {
                        ...ch,
                        members: [
                          ...(ch.members || []),
                          {
                            id: c.id,
                            displayName: c.displayName,
                            handle: c.handle,
                            avatarColor: c.avatarColor,
                            avatarUrl: c.avatarUrl,
                            ed25519Public: c.ed25519Public,
                            x25519Public: c.x25519Public,
                            role: 'member',
                            joinedAt: Date.now(),
                          },
                        ],
                      }
                    : ch
                ),
              };
            })
          }
          onRemoveMemberFromGroup={(cid, memberId) =>
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    chats: prev.chats.map((c) =>
                      c.id === cid
                        ? {
                            ...c,
                            senderKey: c.senderKey
                              ? createSenderKey(identity.displayName, c.senderKey.version + 1)
                              : c.senderKey,
                            members: (c.members || []).filter((m) => m.id !== memberId),
                          }
                        : c
                    ),
                  }
                : prev
            )
          }
          onUpdateChannelInfo={(cid, patch) =>
            setState((prev) =>
              prev ? { ...prev, chats: prev.chats.map((c) => (c.id === cid ? { ...c, ...patch } : c)) } : prev
            )
          }
          onUpdateChatAvatar={(cid, avatarUrl) =>
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    chats: prev.chats.map((c) =>
                      c.id === cid && (c.kind !== 'channel' || c.isOwner) ? { ...c, avatarUrl } : c
                    ),
                  }
                : prev
            )
          }
          onUpdateChannelSettings={(cid, patch: Partial<ChannelSettings>) =>
            setState((prev) =>
              prev
                ? {
                    ...prev,
                  chats: prev.chats.map((c) =>
                      c.id === cid && (c.kind !== 'channel' || c.isOwner)
                        ? {
                            ...c,
                            channelSettings: {
                              onlyAdminsPost: true,
                              slowModeSeconds: 0,
                              commentsEnabled: false,
                              signatureEnabled: true,
                              notifySubscribers: true,
                              publicDirectory: true,
                              ...(c.channelSettings || {}),
                              ...patch,
                            },
                          }
                        : c
                    ),
                  }
                : prev
            )
          }
          onToggleChannelAdmin={(cid, contactId) => {
            const target = state.contacts.find((c) => c.id === contactId);
            setState((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                chats: prev.chats.map((c) => {
                  if (c.id !== cid || !c.isOwner) return c;
                  const admins = c.adminIds || [];
                  const exists = admins.includes(contactId);
                  return {
                    ...c,
                    adminIds: exists ? admins.filter((id) => id !== contactId) : [...admins, contactId],
                  };
                }),
              };
            });
            if (target) notify(`دسترسی مدیریت ${target.displayName} به‌روزرسانی شد.`);
          }}
          onDeleteChat={handleDeleteChat}
          contactInvites={(activeChat ? state.messages[activeChat.id] || [] : [])
            .map((m) => m.invite)
            .filter((x): x is NonNullable<typeof x> => Boolean(x))}
          onJoinInviteCard={(raw) => {
            void joinByPayload(raw);
          }}
          onShareInvite={(cid) => setShareInviteChatId(cid)}
          onPublishShortLink={publishShortLink}
          onNotify={notify}
        />
      </div>
      </div>}

      <NavDrawer
        open={drawerOpen}
        identity={identity}
        theme={state.theme}
        online={state.transport.online}
        relayPoolCount={relayPool.length}
        nearbyCount={nearby.length}
        passcodeEnabled={state.passcodeEnabled}
        onClose={() => setDrawerOpen(false)}
        onToggleTheme={() =>
          setState((prev) => (prev ? { ...prev, theme: prev.theme === 'light' ? 'dark' : 'light' } : prev))
        }
        onCopyHandle={() => {
          publishShortLink(myShortCode, myCompactCard);
          navigator.clipboard?.writeText(myShortLink);
          notify('لینک دعوت شما کپی شد.');
        }}
        onOpenIdentity={() => setIdentityOpen(true)}
        onOpenAddContact={() => {
          setAddContactTab('code');
          setAddContactOpen(true);
        }}
        onOpenCreateGroup={() => setCreateMode('group')}
        onOpenCreateChannel={() => setCreateMode('channel')}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenStudio={() => navigate('studio')}
        onLockNow={() => {
          passcodeRef.current = undefined;
          setLocked(true);
          setState(null);
        }}
        onOpenHelp={() => setHelpContact('help')}
        onOpenContact={() => setHelpContact('contact')}
      />

      <ContactsModal
        open={contactsOpen}
        contacts={state.contacts}
        chats={state.chats}
        onClose={() => setContactsOpen(false)}
        onOpenChat={(cid) => {
          setContactsOpen(false);
          selectChat(cid);
        }}
        onOpenContactChat={(id) => {
          setContactsOpen(false);
          selectChat(`dm-${id}`);
        }}
        onAddContact={() => {
          setContactsOpen(false);
          setAddContactTab('code');
          setAddContactOpen(true);
        }}
        onCreateGroup={() => {
          setContactsOpen(false);
          setCreateMode('group');
        }}
        onCreateChannel={() => {
          setContactsOpen(false);
          setCreateMode('channel');
        }}
        onInviteContact={(contact) => {
          publishShortLink(myShortCode, myCompactCard);
          navigator.clipboard?.writeText(myShortLink);
          notify(`لینک دعوت شما برای ${contact.displayName} کپی شد.`);
        }}
        onDeleteContact={handleDeleteContact}
      />

      <IdentityModal
        open={identityOpen}
        identity={identity}
        onClose={() => setIdentityOpen(false)}
        onUpdateIdentity={(patch) =>
          setState((prev) =>
            prev?.identity
              ? {
                  ...prev,
                  identity: {
                    ...prev.identity,
                    ...patch,
                    ...(patch.username
                      ? { handle: `@${patch.username}` }
                      : patch.displayName && !prev.identity.username
                        ? { handle: makeHandle(patch.displayName, prev.identity.id) }
                        : {}),
                  },
                  chats:
                    'avatarUrl' in patch
                      ? prev.chats.map((c) => (c.kind === 'saved' ? { ...c, avatarUrl: patch.avatarUrl } : c))
                      : prev.chats,
                }
              : prev
          )
        }
        onPublishShortLink={publishShortLink}
        onNotify={notify}
      />

      <AddContactModal
        open={addContactOpen}
        identity={identity}
        contacts={state.contacts}
        nearbyPeers={nearby}
        phoneBook={state.phoneBook}
        initialInvite={pendingInvite || undefined}
        initialTab={addContactTab}
        nearbyRoomCode={state.settings.nearbyRoomCode}
        relayLive={relayStatus.connected}
        onClose={() => {
          setAddContactOpen(false);
          if (pendingInvite) {
            setPendingInvite(null);
            clearInviteFromLocation();
          }
        }}
        onScanNearby={() => {
          busRef.current?.queryNearbyPeers();
          busRef.current?.announcePresence(identityToCard(identity), identity.mailboxTag);
        }}
        onResolveShortCode={resolveShortCode}
        onPublishShortLink={publishShortLink}
        onAddContactCard={addContactCard}
        onJoinGroupInvite={joinGroupInvite}
        onJoinChannelInvite={joinChannelInvite}
        onSavePhoneBook={savePhoneBook}
        onInvitePhone={(entry) => {
          setState((prev) =>
            prev
              ? {
                  ...prev,
                  phoneBook: prev.phoneBook.map((p) =>
                    p.phone === entry.phone ? { ...p, invitedAt: Date.now() } : p
                  ),
                }
              : prev
          );
          notify(`لینک کوتاه دعوت برای ${entry.name} کپی شد.`);
        }}
        onJoinNearbyRoom={joinNearbyRoom}
        onLeaveNearbyRoom={() => updateSettings({ nearbyRoomCode: undefined })}
        onOpenSecondDevice={() => window.open(`${window.location.pathname}?device=2`, '_blank')}
        onNotify={notify}
      />

      <CreateGroupChannelModal
        mode={createMode}
        contacts={state.contacts}
        onClose={() => setCreateMode(null)}
        onCreateGroup={createGroup}
        onCreateChannel={createChannel}
      />

      <ShareInviteModal
        chat={state.chats.find((c) => c.id === shareInviteChatId) || null}
        contacts={state.contacts}
        onClose={() => setShareInviteChatId(null)}
        onShare={(ids) => {
          if (shareInviteChatId) shareInvite(shareInviteChatId, ids);
        }}
        onCopyLink={() => {
          const target = state.chats.find((c) => c.id === shareInviteChatId);
          if (!target) return;
          const meta = buildChatInvite(target);
          if (!meta) return;
          publishShortLink(meta.code, meta.payload);
          navigator.clipboard?.writeText(meta.linkUrl);
          notify('لینک دعوت کپی شد.');
        }}
      />

      <HelpContactModal
        mode={helpContact}
        onClose={() => setHelpContact(null)}
        onOwnerRecovery={() => setOwnerRecoveryOpen(true)}
      />

      <OwnerRecoveryDialog
        open={ownerRecoveryOpen}
        identity={identity}
        cloudUrl={resolveCloud(state.settings).url}
        onClose={() => setOwnerRecoveryOpen(false)}
        onRestore={(recovered) => setState((prev) => (prev ? { ...prev, identity: recovered } : prev))}
      />

      <SettingsModal
        open={settingsOpen}
        identity={identity}
        settings={state.settings}
        blocked={state.blocked || []}
        moderation={state.moderation}
        reports={cyrusReports}
        owner={moderator}
        relayLive={relayStatus.connected}
        onBlock={cyrusBlock}
        onModerate={cyrusModerate}
        onDismissReport={dismissReport}
        theme={state.theme}
        passcodeEnabled={state.passcodeEnabled}
        vaultBytes={inspectVaultStatus().sizeBytes}
        phoneBookCount={state.phoneBook.length}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={updateSettings}
        onToggleTheme={() =>
          setState((prev) => (prev ? { ...prev, theme: prev.theme === 'light' ? 'dark' : 'light' } : prev))
        }
        onSetPasscode={(pass) => {
          if (pass) {
            passcodeRef.current = pass;
            const next = { ...state, passcodeEnabled: true };
            saveVault(next, pass);
            setState(next);
          } else {
            passcodeRef.current = undefined;
            const next = { ...state, passcodeEnabled: false };
            saveVault(next, undefined);
            setState(next);
          }
        }}
        onSyncNow={() => syncRelay(true)}
        onExportBackup={(pass) => {
          const raw = exportEncryptedBackup(state, pass);
          const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = 'pasargad-backup.gereh';
          a.click();
          URL.revokeObjectURL(url);
          notify('فایل پشتیبان ساخته شد.');
        }}
        onImportBackup={(file, pass) => {
          const reader = new FileReader();
          reader.onload = () => {
            const restored = importEncryptedBackup(String(reader.result || ''), pass);
            if (!restored) return notify('رمز یا فایل پشتیبان معتبر نیست.');
            const migrated = upgradeStateIfNeeded(restored);
            saveVault(migrated, passcodeRef.current);
            setState(migrated);
            setSettingsOpen(false);
            notify('پشتیبان بازیابی شد.');
          };
          reader.readAsText(file);
        }}
        onWipeAll={wipeAll}
        onNotify={notify}
        onOpenBotChat={openBotChat}
      />

      <ImageLightbox item={lightbox} onClose={() => setLightbox(null)} />

      <MeshPanel
        open={meshOpen}
        controller={mesh}
        snapshot={meshStatus}
        bluetoothStatus={bluetoothStatus}
        localRelay={localRelayStatus}
        nostrStatus={nostrStatus}
        hopLimit={meshHopLimit}
        only={Boolean(state.settings.meshOnly)}
        forward={state.settings.meshForward !== false}
        initialCode={meshCode}
        onOnly={(meshOnly) => updateSettings({ meshOnly })}
        onForward={(meshForward) => updateSettings({ meshForward })}
        onConnectBluetooth={() => {
          void bleRef.current?.connect().then((ok) => {
            if (ok) notify('اتصال بلوتوث برقرار شد.');
          });
        }}
        onDisconnectBluetooth={() => bleRef.current?.disconnect()}
        onHopLimit={setMeshHopLimit}
        onTraceroute={(target) => {
          localRelayRef.current?.sendTraceroute(target, meshHopLimit);
        }}
        onSyncDtn={() => {
          localRelayRef.current?.requestDtnSync();
          void localRelayRef.current?.refreshServerStats();
        }}
        onDeleteDtn={(id) => localRelayRef.current?.removeLocalDtnBundle(id)}
        onAddNostrRelay={(url) => Boolean(nostrRef.current?.addRelay(url, true))}
        onRemoveNostrRelay={(url) => nostrRef.current?.removeRelay(url)}
        onOpenSecurityLab={() => setSecurityOpen(true)}
        onOpenRouteLog={() => setRouteLogOpen(true)}
        onClose={closeMesh}
        onContact={(card) => {
          addContactCard(card);
          setMeshOpen(false);
        }}
        notify={notify}
      />

      <RouteLogModal
        open={routeLogOpen}
        onClose={closeRouteLog}
        onNotify={notify}
      />

      <SecurityTestsModal
        open={securityOpen}
        rejectedCount={state.rejectedCount}
        onClose={closeSecurity}
      />

      <MeshDiagnosticsSheet
        open={diagOpen}
        onClose={closeDiag}
        meshStatus={meshStatus}
        bluetoothStatus={bluetoothStatus}
        localRelay={localRelayStatus}
        nostrStatus={nostrStatus}
        relayStatus={relayStatus}
        nearbyPeers={nearby}
        dtnManager={dtnManagerRef.current!}
        hybridCoordinator={hybridRef.current!}
      />

      {alertBanner && (
        <button
          type="button"
          onClick={() => {
            if (alertBanner.chatId) {
              selectChat(alertBanner.chatId);
              setSection('chats');
            }
            setAlertBanner(null);
          }}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-2rem)] max-w-md p-3.5 rounded-2xl shadow-2xl border-2 flex items-center gap-3 text-right cursor-pointer anim-modal"
          style={{
            backgroundColor: 'var(--tg-modal-bg)',
            borderColor: alertBanner.priority === 'high' ? '#f59e0b' : 'var(--tg-accent)',
            color: 'var(--tg-text)',
          }}
        >
          <span
            className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center text-white"
            style={{ backgroundColor: alertBanner.priority === 'high' ? '#d97706' : 'var(--tg-accent)' }}
          >
            <Bell size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold truncate">
              {alertBanner.title}
              {alertBanner.transport ? ` · ${ROUTE_LABELS[mapTransportToRoute(alertBanner.transport)]}` : ''}
            </span>
            <span className="block text-[11px] truncate opacity-80">{alertBanner.previewText}</span>
          </span>
        </button>
      )}

      <SecondDeviceModal
        open={dupDetected}
        relayLive={relayStatus.connected}
        onClose={() => {
          dismissedDupRef.current = true;
          setDupDetected(false);
        }}
        onCreateHere={switchToSecondDeviceHere}
        onOpenNewTab={() => window.open(`${window.location.pathname}?device=2`, '_blank')}
        onOpenInvite={() => {
          setDupDetected(false);
          setIdentityOpen(true);
        }}
      />

      {toast && (
        <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[60] pointer-events-none px-4">
          <div role="status" className="px-4 py-2.5 rounded-2xl text-xs font-semibold text-white bg-slate-900/90 shadow-xl backdrop-blur text-center anim-modal">
            {toast}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
