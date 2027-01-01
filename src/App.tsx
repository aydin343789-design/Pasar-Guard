'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Clapperboard, Film, Globe2, MessageCircle, Server, Network, Radio, Settings, Users } from 'lucide-react';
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
  cloudHealth,
  cloudFetchAsset,
  cloudNotifyPush,
  cloudRegisterFcmToken,
  cloudStoreEnvelope,
  cloudUploadAsset,
  cloudPublishReel,
  cloudPublishChannelMessage,
  cloudListChannelMessages,
  cloudListReels,
  resolveCloud,
  cloudTurnIceServers,
} from './core/cloud';
import {
  fetchMembershipCounts,
  flushMembershipQueue,
  isJoined,
  isMembershipChat,
  memberCountLabel,
  membershipTarget,
  pendingMembership,
  queueMembership,
  withCount,
} from './core/membership';
import { claimNotificationEvent, requestNotificationPermission, setAppBadge, showSystemNotification } from './core/notifications';
import { PasargadAgent } from './core/pasargadAgent';
import { buildContactInvite } from './core/contactInvite';
import { LanMesh, signMeshReceipt, verifyMeshReceipt, type MeshSnapshot } from './core/lanMesh';
import { carryFrame, listCarriedFrames } from './core/meshCarry';
import { createMeshSync, markMeshFrameSeen, type MeshSync } from './core/meshSync';
import { prefetchConnectFeeds, PREFETCH_INTERVAL_MS } from './core/feedPrefetch';
import { clearFeedCache, type FeedChannelRecord } from './core/feedCache';
import { openAsset } from './core/largeMedia';
import { makeMeshItem, type MeshItem, MESH_LIFETIME, MeshStorage } from './core/meshStorage';
import { PublicMqttRelay, type RelayConnectionSnapshot } from './core/mqttRelay';
import { buildInitialState, PROTECTED_CHAT_IDS, upgradeStateIfNeeded } from './core/seed';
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
  disableIsolatedDeviceTab,
  enableIsolatedDeviceTab,
  exportEncryptedBackup,
  importEncryptedBackup,
  inspectVaultStatus,
  isIsolatedDeviceTab,
  loadVault,
  readMediaSpace,
  saveVault,
  suspendVaultWrites,
  wipeVaultCompletely,
} from './core/vault';
import { clearVaultMedia, hasVaultReferences, hydrateVaultState } from './core/vaultMedia';
import { AddContactModal } from './components/AddContactModal';
import { ChatInfoDrawer } from './components/ChatInfoDrawer';
import { ChatWindow } from './components/ChatWindow';
import { ContactsModal } from './components/ContactsModal';
import { exportEncryptedContactsBackup, importEncryptedContactsBackup } from './core/contactBackup';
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
import { RouteLogSheet } from './components/RouteLogSheet';
import { CyrusHome } from './components/CyrusHome';
import { UpdateNotice, type AppUpdateInfo } from './components/UpdateNotice';
import { RelayHub } from './components/RelayHub';
import { CreatorStudioPanel } from './components/CreatorStudioPanel';
import { NostrRelayPool, type PoolRelayStatus } from './core/nostrRelay';
import { ConnectPanel } from './components/ConnectPanel';
import { TelegramRoutesPanel } from './components/TelegramRoutesPanel';
import { HelpContactModal } from './components/HelpContactModal';
import { avatarToDataUrl, connectAddChannel, connectListSnapshot, connectRefreshChannel, detectConnectWorkerVersion, resolveChannelAvatars, type ConnectChannel, type ConnectPost, type ConnectPostsByChannel } from './core/connect';
import {
  channelsFromState,
  connectChatId,
  mergeConnectPosts,
  mergeConnectSnapshot,
  readConnectSnapshot,
  writeConnectSnapshot,
} from './core/connectChat';
import { fetchBotUpdates, rememberBotChat, resolveBotConfig, sendBotMessage, type BotPlatform } from './core/bots';
import { downloadBotMedia, outgoingKind, sendBotFile, type OutgoingBotFile } from './core/botMedia';
import { AI_CHAT_ID, aiMessage, appendChatMessage, askAi, buildAiMessages, buildAutoReply, ensureAiChat } from './core/ai';
import { answerHelpQuestion, ensureHelpChat, HELP_CHAT_ID, helpMessage, helpTypingDelay } from './core/helpAgent';
import { base64ToBytes, blobToBase64, enableNativeDownloads, isNativeApp, nativeBridge, onNative } from './core/native';
import { useIncomingAlerts } from './core/useIncomingAlerts';
import { dismissRelease, findNewRelease } from './core/updateCheck';
import { closeTopLayer, useBackLayer } from './core/backStack';
import { KEEP_MESSAGES, orphanedAssetIds, purgeReadPrivateMessages, trimMessages } from './core/retention';
import { PersistentDtnManager } from './core/persistentDtn';
import { capBySize, shrinkImageDataUrl } from './core/storage';
import { parseReaction, reactionMsgId, setReaction } from './core/reactions';
import { configureDownloads } from './core/downloads';
import { mapTransportToRoute, recordRouteLog, type RouteErrorCode, type RoutePayloadKind } from './core/routeLog';
import { recordMeshDiagnostic, type MeshDiagnosticEvent, type MeshDiagnosticMedium, type MeshDiagnosticReason, type MeshDiagnosticResult } from './core/meshDiagnostics';
import { createNativeMeshSession, signNativeMeshAck, signNativeMeshChallenge, verifyNativeMeshAck, verifyNativeMeshChallenge, type NativeMeshAck, type NativeMeshChallenge } from './core/nativeMeshProtocol';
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

const RELAY_PREFIX = 'gereh/v2';
const APP_RELEASE_NUMBER = Number(process.env.NEXT_PUBLIC_RELEASE_NUMBER || 0);
const EMPTY_MESH: MeshSnapshot = { peers: [], pending: 0, sent: 0, received: 0 };

function routeErrorCode(error: unknown): RouteErrorCode {
  const value = String(error instanceof Error ? error.message : error || '').toLowerCase();
  if (!navigator.onLine || value.includes('offline')) return 'offline';
  if (value.includes('timeout') || value.includes('timed out')) return 'timeout';
  if (value.includes('auth') || value.includes('401') || value.includes('403')) return 'auth';
  if (value.includes('network') || value.includes('fetch') || value.includes('connection')) return 'network';
  if (value.includes('quota') || value.includes('capacity') || value.includes('storage')) return 'capacity';
  return 'unknown';
}

function logRoute(direction: 'send' | 'receive' | 'retry' | 'forward', transport: string, outcome: 'delivered' | 'relayed' | 'queued' | 'failed' | 'rejected', payloadKind: RoutePayloadKind = 'unknown', details?: { sizeBytes?: number; error?: unknown; relayLabel?: string; retryCount?: number; queueDepth?: number; latencyMs?: number }) {
  recordRouteLog({ direction, route: mapTransportToRoute(transport), relayLabel: details?.relayLabel, outcome, payloadKind, sizeBytes: details?.sizeBytes, errorCode: outcome === 'failed' || outcome === 'rejected' ? routeErrorCode(details?.error) : 'none', retryCount: details?.retryCount, queueDepth: details?.queueDepth, latencyMs: details?.latencyMs });
}

function encodeNativeMeshPayload(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const ACK_PREFIX = 'PGACK1:';
const FRAME_TTL_MS = 72 * 3600_000;

/** Same message -> same bytes, so phones never store or forward it twice within a carry period. */
function nativeEnvelopeFrame(wire: string, mailboxTag: string, createdAt: number): string {
  const at = createdAt + Math.max(0, Math.floor((Date.now() - createdAt) / FRAME_TTL_MS)) * FRAME_TTL_MS;
  return encodeNativeMeshPayload(JSON.stringify({ kind: 'envelope', wire, to: mailboxTag, at }));
}

function mailboxTags(state: GerehAppState): string[] {
  if (!state.identity) return [];
  return [state.identity.mailboxTag, ...state.chats.flatMap((chat) => chat.kind === 'group' ? [deriveMailboxTag(`group:${chat.id}`)]
    : chat.kind === 'channel' && chat.channelId ? [deriveMailboxTag(`channel:${chat.channelId}`)] : [])];
}

function decodeNativeMeshPayload(value: string): string {
  return new TextDecoder().decode(base64ToBytes(value));
}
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
    cyrusTopics.bans(),
    cyrusTopics.takedowns(),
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
  const dtnRef = useRef<PersistentDtnManager | null>(null);
  const poolRef = useRef<NostrRelayPool | null>(null);
  const cloudStoredRef = useRef<Set<string>>(new Set());
  const ackSentRef = useRef<Map<string, number>>(new Map());
  const [poolStatus, setPoolStatus] = useState<PoolRelayStatus[]>([]);
  const [outboxWaiting, setOutboxWaiting] = useState(0);
  const [relayHubOpen, setRelayHubOpen] = useState(false);
  const closeRelayHub = useCallback(() => setRelayHubOpen(false), []);
  useBackLayer(relayHubOpen, closeRelayHub);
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
  const [helpBusy, setHelpBusy] = useState(false);
  activeChatIdRef.current = activeChatId;
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [section, setSection] = useState<'chats' | 'cyrus' | 'connect' | 'routes' | 'studio'>(() => window.location.hash.startsWith('#routes') || window.location.hash.startsWith('#shield') ? 'routes' : window.location.hash.startsWith('#connect') ? 'connect' : window.location.hash.startsWith('#cyrus') ? 'cyrus' : 'chats');
  const [cyrusTarget, setCyrusTarget] = useState(() => window.location.hash.match(/^#cyrus\/([a-f0-9]{24})$/)?.[1]);
  const [mesh, setMesh] = useState<LanMesh | null>(null);
  const [meshStatus, setMeshStatus] = useState<MeshSnapshot>(EMPTY_MESH);
  const [nativeMeshActive, setNativeMeshActive] = useState(false);
  const [nativeMeshLifecycle, setNativeMeshLifecycle] = useState<'idle' | 'starting' | 'scanning' | 'error'>('idle');
  const [nativeMeshPeers, setNativeMeshPeers] = useState(0);
  const [nativeMeshConnected, setNativeMeshConnected] = useState(0);
  const [nativeMeshDiscovered, setNativeMeshDiscovered] = useState(0);
  const [nativeMeshReadiness, setNativeMeshReadiness] = useState<import('./core/native').NativeMeshReadiness | null>(null);
  const nativeMeshActiveRef = useRef(false);
  const nativeMeshConnectedRef = useRef(0);
  const nativeMeshAuthenticatedRef = useRef(0);
  nativeMeshActiveRef.current = nativeMeshActive;
  nativeMeshConnectedRef.current = nativeMeshConnected;
  nativeMeshAuthenticatedRef.current = nativeMeshPeers;
  const meshAuthChallengeRef = useRef<NativeMeshChallenge | null>(null);
  const meshAuthSeenChallengesRef = useRef<Set<string>>(new Set());
  const meshAuthSeenAcksRef = useRef<Set<string>>(new Set());
  const meshAuthPeersRef = useRef<Set<string>>(new Set());
  const [meshRetryKey, setMeshRetryKey] = useState(0);
  const meshPermissionAttemptedRef = useRef(false);
  const [meshOpen, setMeshOpen] = useState(() => window.location.hash.startsWith('#mesh='));
  const [routeLogOpen, setRouteLogOpen] = useState(false);
  const [meshCode, setMeshCode] = useState(() => window.location.hash.startsWith('#mesh=') ? window.location.hash.slice(6) : '');
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  const [cloudReachable, setCloudReachable] = useState(false);
  const [cloudHealthChecked, setCloudHealthChecked] = useState(false);
  const [appVisible, setAppVisible] = useState(() => document.visibilityState !== 'hidden');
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
  useEffect(() => {
    if (state && (!activeChatId || !state.chats.some((c) => c.id === activeChatId)) && state.chats.length) {
      setActiveChatId(state.chats[0].id);
    }
  }, [state, activeChatId]);

  // Apply theme & wallpaper
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state?.theme || 'light');
    document.documentElement.setAttribute('data-wallpaper', state?.settings?.wallpaper || 'pasargad');
    document.documentElement.style.setProperty('--pas-wallpaper', `url("${brandAsset(state?.settings.artwork?.wallpaper, PASARGAD_WALLPAPER)}")`);
  }, [state?.theme, state?.settings]);

  useEffect(() => {
    if (!appVisible || !state?.identity || state.settings.meshOnly) {
      setCloudReachable(false);
      setCloudHealthChecked(false);
      return;
    }
    let cancelled = false;
    let checking = false;
    const checkCloudRoute = async () => {
      if (checking) return;
      checking = true;
      const { url } = resolveCloud(state.settings);
      try {
        // Android WebView can retain a stale offline flag while the native route works.
        const health = await cloudHealth(url);
        if (!cancelled) setCloudReachable(Boolean(health?.ok));
      } finally {
        checking = false;
        if (!cancelled) setCloudHealthChecked(true);
      }
    };
    void checkCloudRoute();
    const interval = window.setInterval(() => { void checkCloudRoute(); }, 30_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [appVisible, browserOnline, state?.identity?.id, state?.settings?.cloudUrl, state?.settings?.meshOnly]);

  useEffect(() => {
    // Android WebView can miss online/offline events while suspended; reconcile on resume and visibility changes.
    const syncNetworkState = () => setBrowserOnline(navigator.onLine);
    syncNetworkState();
    window.addEventListener('online', syncNetworkState);
    window.addEventListener('offline', syncNetworkState);
    window.addEventListener('focus', syncNetworkState);
    window.addEventListener('pageshow', syncNetworkState);
    document.addEventListener('visibilitychange', syncNetworkState);
    return () => {
      window.removeEventListener('online', syncNetworkState);
      window.removeEventListener('offline', syncNetworkState);
      window.removeEventListener('focus', syncNetworkState);
      window.removeEventListener('pageshow', syncNetworkState);
      document.removeEventListener('visibilitychange', syncNetworkState);
    };
  }, []);

  // Keep native discovery dormant while the app is backgrounded or locked.
  useEffect(() => {
    const visibilityChanged = () => setAppVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', visibilityChanged);
    const stopNativeState = onNative('appState', (event) => {
      if (typeof event.active === 'boolean') setAppVisible(event.active);
    });
    return () => {
      document.removeEventListener('visibilitychange', visibilityChanged);
      stopNativeState();
    };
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

  // Private-chat history is ephemeral: once a direct chat is read and left,
  // remove its local messages and any now-unreferenced large attachments.
  const purgeReadPrivateChat = (chatId: string | null) => {
    if (!chatId) return;
    const current = stateRef.current;
    const chat = current?.chats.find((item) => item.id === chatId);
    if (!current || chat?.kind !== 'direct' || chat.helpAgent || (chat.unreadCount || 0) > 0) return;
    const oldMessages = current.messages[chatId] || [];
    if (!oldMessages.length) return;
    const { kept: pending, removed } = purgeReadPrivateMessages(oldMessages);
    const next = { ...current, messages: { ...current.messages, [chatId]: pending } };
    stateRef.current = next;
    setState(next);
    const orphaned = orphanedAssetIds(removed, next);
    const space = current.identity?.id;
    if (space && orphaned.length) {
      const storage = new MeshStorage(space);
      void Promise.all(orphaned.map((id) => storage.delete(id))).catch(() => {});
    }
  };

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
      purgeReadPrivateChat(activeChatIdRef.current);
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
  // Older cached snapshots may not contain avatarUrl; rebuild real candidates.
  const hydrateAvatars = useCallback(async (channels: ConnectChannel[]) => {
    const current = stateRef.current;
    if (!current) return;
    const { url } = resolveCloud(current.settings || { cloudUrl: '', vapidKey: '' });
    const version = '1.7.0';
    for (const channel of channels) {
      const resolved = resolveChannelAvatars(url, channel, version);
      const primary = channel.avatarUrl || resolved.avatarUrl;
      const fallback = channel.fallbackAvatarUrl || resolved.fallbackAvatarUrl;
      if (!primary && !fallback) continue;
      const id = connectChatId(channel.id);
      const chat = stateRef.current?.chats.find((c) => c.id === id);
      if (!chat || chat.avatarUrl?.startsWith('data:')) continue;
      const dataUrl = await avatarToDataUrl(primary, fallback);
      const cur = stateRef.current;
      if (!dataUrl || !cur) continue;
      const next = { ...cur, chats: cur.chats.map((c) => (c.id === id ? { ...c, avatarUrl: dataUrl } : c)) };
      stateRef.current = next;
      setState(next);
    }
  }, []);

  const applyConnectSnapshot = useCallback((channels: ConnectChannel[], posts: ConnectPostsByChannel) => {
    const current = stateRef.current;
    if (!current) return;
    writeConnectSnapshot(channels, posts);
    const next = mergeConnectSnapshot(current, channels, posts);
    stateRef.current = next;
    setState(next);
    void hydrateAvatars(channels);
  }, [hydrateAvatars]);

  /**
   * Posts from the background prefetch or from a nearby phone: merged silently, and only into
   * channels the user already follows (the offline cache keeps the rest for passing on).
   * Posts from a nearby phone never replace ones already here and carry a visible origin label;
   * the next internet refresh replaces them with the real post.
   */
  const mergeQuietFeedPosts = useCallback((channelId: string, posts: ConnectPost[], meshLabel?: string) => {
    const current = stateRef.current;
    if (!current || !posts.length) return;
    const channel = channelsFromState(current).find((item) => item.id === channelId);
    if (!channel) return;
    const known = new Set((current.messages[connectChatId(channelId)] || []).map((message) => message.id));
    const incoming = meshLabel
      ? posts.filter((post) => !known.has(`connect-post-${post.id}`)).map((post) => ({
          ...post,
          forwardedFrom: post.forwardedFrom ? `${meshLabel} · ${post.forwardedFrom}` : meshLabel,
        }))
      : posts;
    if (!incoming.length) return;
    const merged = mergeConnectPosts(current, channel, incoming);
    if (!merged.added) return;
    stateRef.current = merged.state;
    setState(merged.state);
  }, []);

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
        stateRef.current = next;
        setState(next);
        void hydrateAvatars(cached.channels);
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
    if (verifiedMesh) {
      dtnRef.current?.markOutboxAttempt(envelopeId, 'dtn', true);
      dtnRef.current?.removeOutbox(envelopeId);
      poolRef.current?.forget(envelopeId);
    }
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
    // Several routes deliver the same message; one receipt per half minute is enough.
    const now = Date.now();
    if (now - (ackSentRef.current.get(envelopeId) || 0) < 30_000) return;
    const currentMesh = meshRef.current;
    const bridge = nativeBridge();
    if (assetId && (!currentMesh || !await currentMesh.storage.get(assetId))) return;
    if (assetId && currentMesh) await currentMesh.storage.pin(assetId);
    ackSentRef.current.set(envelopeId, now);
    if (ackSentRef.current.size > 500) ackSentRef.current.delete(ackSentRef.current.keys().next().value as string);
    const receipt = signMeshReceipt(identity, envelopeId, target);
    const sealed = ACK_PREFIX + JSON.stringify(receipt);
    if (!stateRef.current?.settings.meshOnly) {
      relayRef.current?.publish(`${RELAY_PREFIX}/ack/${target}`, sealed);
      poolRef.current?.publish(`ack:${envelopeId}`, target, sealed);
    }
    if (currentMesh) await currentMesh.publish(await makeMeshItem('receipt', new Blob([JSON.stringify(receipt)])));
    // Envelopes and receipts are end-to-end encrypted/signed, so any neighbour may carry them.
    if (bridge && nativeMeshActiveRef.current && nativeMeshConnectedRef.current > 0) {
      void bridge.sendNativeMesh({ payload: encodeNativeMeshPayload(JSON.stringify({ kind: 'receipt', receipt, to: target, at: now })) }).catch(() => {});
    }
  }, []);

  /** Only a receipt signed by the actual recipient removes a message from the offline queue. */
  const acceptReceipt = useCallback((receipt: ReturnType<typeof signMeshReceipt>) => {
    const current = stateRef.current;
    if (!current?.identity || receipt?.to !== current.identity.mailboxTag) return;
    const target = current.chats.find((chat) => chat.kind === 'direct'
      && current.messages[chat.id]?.some((message) => message.outgoing && message.proof?.envelopeId === receipt.envelopeId));
    const mailbox = dtnRef.current?.listOutbox().find((record) => record.id === receipt.envelopeId)?.mailboxTag;
    const contact = current.contacts.find((item) => target ? item.id === target.contactId : item.mailboxTag === mailbox);
    if (contact && verifyMeshReceipt(receipt, contact.ed25519Public)) markDelivered(receipt.envelopeId, true);
  }, [markDelivered]);

  const ingest = useCallback(
    (wire: string, transport: TransportMode) => {
      const current = stateRef.current;
      if (!current?.identity) return { ok: false, detail: 'هویت آماده نیست.' };
      const env = decodeWirePacket(wire);
      if (!env) return { ok: false, detail: 'قالب بسته معتبر نیست.' };

      // Synchronous dedup prevents duplicates & ratchet races when the same packet
      // arrives simultaneously from EMQX, HiveMQ, BroadcastChannel, and localStorage.
      if (seenIdsRef.current.has(env.id) || current.seenEnvelopeIds.includes(env.id)) {
        if (env.t === 'dm' && transport === 'relay') {
          const senderMb = envSenderMailboxRef.current.get(env.id);
          if (senderMb) {
            relayRef.current?.publish(`${RELAY_PREFIX}/ack/${senderMb}`, env.id);
          }
        }
        // The sender retries because our receipt got lost: sign it again.
        if (env.t === 'dm' && env.mb === current.identity.mailboxTag) {
          const chat = current.chats.find((item) => item.kind === 'direct'
            && current.messages[item.id]?.some((message) => !message.outgoing && !message.media?.transfer && message.proof?.envelopeId === env.id));
          const sender = current.contacts.find((item) => item.id === chat?.contactId);
          if (sender) void acknowledgeMesh(current.identity, env.id, sender.mailboxTag).catch(() => {});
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
        if (!res.ok) return { ok: false, detail: res.code };
        const data = res.data;
        logRoute('receive', transport, 'delivered', data.media?.kind === 'image' ? 'image' : data.media?.kind === 'voice' ? 'file' : data.media ? 'file' : 'text', { sizeBytes: data.media?.sizeBytes });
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

        void acknowledgeMesh(current.identity, data.envelopeId, data.contact.mailboxTag, data.media?.transfer?.id).catch(() => {});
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
        if (!res.ok) return { ok: false, detail: res.code };
        const d = res.data;
        logRoute('receive', transport, 'delivered', d.media?.kind === 'image' ? 'image' : d.media?.kind === 'voice' ? 'file' : d.media ? 'file' : 'text', { sizeBytes: d.media?.sizeBytes });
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
        if (!res.ok) return { ok: false, detail: res.code };
        const d = res.data;
        logRoute('receive', transport, 'delivered', 'text');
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
        return { ok: true, chatId: chat.id };
      }
      return { ok: false, detail: 'نوع نامشخص' };
    },
    [acknowledgeMesh, notify]
  );

  const ingestLatestRef = useRef(ingest);
  ingestLatestRef.current = ingest;

  const meshIdentityId = locked ? undefined : state?.identity?.id;
  const hasConnectedNostrRelay = poolStatus.some((relay) => relay.connected);
  const hasUsableAppRoute = cloudReachable || relayStatus.connected || hasConnectedNostrRelay;
  const internetRouteCandidate = browserOnline || hasUsableAppRoute;
  // Start offline discovery only after the real Cloudflare and app-relay routes are unavailable.
  const offlineMeshMode = Boolean(state?.settings.meshOnly)
    || (!hasUsableAppRoute && cloudHealthChecked);
  // Read at cleanup time so the logged stop reason is the real one, not the
  // stale value captured when the effect started.
  const meshAppVisibleRef = useRef(appVisible);
  const meshLockedRef = useRef(locked);
  const meshOfflineModeRef = useRef(offlineMeshMode);
  meshAppVisibleRef.current = appVisible;
  meshLockedRef.current = locked;
  meshOfflineModeRef.current = offlineMeshMode;
  useEffect(() => {
    const bridge = nativeBridge();
    if (!bridge || !meshIdentityId || !offlineMeshMode || !appVisible || locked) {
      setNativeMeshLifecycle('idle');
      return;
    }
    let cancelled = false;
    setNativeMeshLifecycle('starting');
    recordMeshDiagnostic({ event: 'agent_started', medium: 'nearby', result: 'info' });

    const ensureAuthChallenge = () => {
      const identity = stateRef.current?.identity;
      if (!identity) return null;
      const existing = meshAuthChallengeRef.current;
      if (existing && existing.expiresAt > Date.now()) return existing;
      const session = createNativeMeshSession();
      const challenge = signNativeMeshChallenge({
        sessionAlias: session.alias,
        packetDigest: bytesToHex(randomBytes(32)),
        expiresAt: session.expiresAt,
        signer: identity.ed25519Public,
        privateKey: identity.ed25519Private,
      });
      meshAuthChallengeRef.current = challenge;
      return challenge;
    };
    const sendAuthChallenge = () => {
      const challenge = ensureAuthChallenge();
      if (!challenge) return;
      void bridge.sendNativeMesh({
        payload: encodeNativeMeshPayload(JSON.stringify({ kind: 'mesh-auth-challenge', challenge })),
      }).catch(() => {});
    };
    let carryTimer: number | null = null;
    /** Hand every carried frame to the neighbours, gently paced so the radio isn't flooded. */
    const forwardCarried = () => {
      const frames = listCarriedFrames();
      if (!frames.length) return;
      let index = 0;
      const next = () => {
        carryTimer = null;
        if (cancelled || index >= frames.length || nativeMeshConnectedRef.current === 0) return;
        void bridge.sendNativeMesh({ payload: frames[index] }).catch(() => {});
        index += 1;
        carryTimer = window.setTimeout(next, 60);
      };
      next();
    };

    // Inventory-first store-and-forward (meshSync.ts); created below once readFrame exists.
    let meshSync: MeshSync | null = null;
    const readFrame = (payload: string, hops = 1) => {
      try {
        const frame = JSON.parse(decodeNativeMeshPayload(payload)) as {
          kind?: string;
          wire?: string;
          receipt?: ReturnType<typeof signMeshReceipt>;
          challenge?: NativeMeshChallenge;
          ack?: NativeMeshAck;
        };
        if (frame.kind === 'mesh-auth-challenge' && frame.challenge) {
          const current = stateRef.current;
          const identity = current?.identity;
          if (!identity) return;
          const trustedContacts = (current.contacts || []).filter((contact) => !contact.invitePending);
          const authenticated = trustedContacts.some((contact) =>
            verifyNativeMeshChallenge(frame.challenge as NativeMeshChallenge, contact.ed25519Public, Date.now(), meshAuthSeenChallengesRef.current).ok
          );
          if (!authenticated) {
            recordMeshDiagnostic({ event: 'peer_rejected', medium: 'nearby', result: 'blocked', reason: 'untrusted_peer' });
            return;
          }
          recordMeshDiagnostic({ event: 'peer_authenticated', medium: 'nearby', result: 'ok' });
          const challenge = frame.challenge;
          const ack = signNativeMeshAck({
            packetDigest: challenge.packetDigest,
            sessionAlias: challenge.sessionAlias,
            status: 'accepted',
            signer: identity.ed25519Public,
            privateKey: identity.ed25519Private,
          });
          void bridge.sendNativeMesh({
            payload: encodeNativeMeshPayload(JSON.stringify({ kind: 'mesh-auth-ack', ack })),
          }).catch(() => {});
          return;
        }
        if (frame.kind === 'mesh-auth-ack' && frame.ack) {
          const challenge = meshAuthChallengeRef.current;
          const ack = frame.ack;
          if (!challenge || ack.status !== 'accepted' || ack.sessionAlias !== challenge.sessionAlias
            || ack.packetDigest !== challenge.packetDigest) return;
          const trustedContacts = (stateRef.current?.contacts || []).filter((contact) => !contact.invitePending);
          for (const contact of trustedContacts) {
            const verified = verifyNativeMeshAck(ack, contact.ed25519Public, Date.now(), meshAuthSeenAcksRef.current);
            if (!verified.ok) continue;
            meshAuthPeersRef.current.add(contact.id);
            nativeMeshAuthenticatedRef.current = meshAuthPeersRef.current.size;
            setNativeMeshPeers(meshAuthPeersRef.current.size);
            recordMeshDiagnostic({ event: 'peer_authenticated', medium: 'nearby', result: 'ok' });
            return;
          }
          recordMeshDiagnostic({ event: 'peer_rejected', medium: 'nearby', result: 'blocked', reason: 'untrusted_peer' });
          return;
        }
        // Inventory / want / item frames of the store-and-forward sync.
        if (meshSync?.handle(frame as unknown as Record<string, unknown>)) return;
        // Application frames are verified end to end (sealed envelopes, signed receipts), so
        // they are accepted from any neighbour, trusted contact or not. This is what lets a
        // stranger's phone relay a message between two contacts.
        if (frame.kind === 'envelope' && frame.wire) {
          markMeshFrameSeen(payload);
          const result = ingest(frame.wire, 'mesh');
          // Not ours: keep the opaque frame and pass it to the next phone we meet (until the hop limit).
          if (!result.ok && (result as { detail?: string }).detail === 'صندوق دیگری') {
            const at = typeof (frame as { at?: unknown }).at === 'number' ? (frame as { at: number }).at : Date.now();
            if (carryFrame(payload, at, Date.now(), hops)) logRoute('forward', 'bluetooth', 'queued', 'text', { sizeBytes: payload.length });
          }
          return;
        }
        if (frame.kind === 'receipt' && frame.receipt) acceptReceipt(frame.receipt);
      } catch {
        recordMeshDiagnostic({ event: 'frame_rejected', medium: 'nearby', result: 'failed', reason: 'unknown' });
      }
    };
    meshSync = createMeshSync({
      send: (json) => {
        void bridge.sendNativeMesh({ payload: encodeNativeMeshPayload(json) }).catch(() => {});
      },
      identity: () => stateRef.current?.identity,
      trustedSigners: () => (stateRef.current?.contacts || []).filter((contact) => !contact.invitePending).map((contact) => contact.ed25519Public),
      acceptEnvelope: (inner, hops) => readFrame(inner, hops),
      onFeed: (record: FeedChannelRecord, posts) => mergeQuietFeedPosts(
        record.channelId,
        posts,
        record.verified ? 'شبکهٔ نزدیک' : 'شبکهٔ نزدیک · تأییدنشده',
      ),
      legacyForward: forwardCarried,
      isConnected: () => nativeMeshConnectedRef.current > 0,
    });
    const stopListening = onNative('nativeMeshFrame', (event) => { if (event.payload) readFrame(event.payload); });
    const stopErrors = onNative('nativeMeshError', () => {
      recordMeshDiagnostic({ event: 'discovery_failed', medium: 'nearby', result: 'failed', reason: 'native_error' });
      notify('راه‌اندازی Mesh با خطا روبه‌رو شد؛ وضعیت مجوزها و رادیوها را بررسی کن.');
    });
    const stopPeerListening = onNative('nativeMeshPeer', (event) => {
      const connected = event.connected || 0;
      const previous = nativeMeshConnectedRef.current;
      nativeMeshConnectedRef.current = connected;
      setNativeMeshConnected(connected);
      if (connected < previous) {
        meshAuthPeersRef.current.clear();
        nativeMeshAuthenticatedRef.current = 0;
        setNativeMeshPeers(0);
      }
      if (connected > 0) sendAuthChallenge();
      if (connected > previous) meshSync?.peerJoined();
      if (connected === 0) {
        meshAuthPeersRef.current.clear();
        nativeMeshAuthenticatedRef.current = 0;
        setNativeMeshPeers(0);
      }
    });
    const stopDiagnostics = onNative('nativeMeshState', (event) => {
      if (!event.event) return;
      if (event.event === 'peer_discovered') setNativeMeshDiscovered((count) => Math.min(32, count + 1));
      if (event.event === 'radio_ready') setMeshRetryKey((current) => current + 1);
      if (event.event === 'radio_blocked') {
        setNativeMeshActive(false);
        setNativeMeshLifecycle('error');
      }
      recordMeshDiagnostic({
        event: event.event as MeshDiagnosticEvent,
        medium: (event.medium || 'unknown') as MeshDiagnosticMedium,
        result: (event.result || 'info') as MeshDiagnosticResult,
        reason: (event.reason || 'none') as MeshDiagnosticReason,
        bytes: event.bytes,
      });
    });
    const startMesh = async () => {
      let readiness = await bridge.getNativeMeshReadiness();
      if (cancelled) return;
      setNativeMeshReadiness(readiness);
      if (!readiness.permissionsGranted) {
        if (meshPermissionAttemptedRef.current) throw new Error('permission');
        meshPermissionAttemptedRef.current = true;
        readiness = await bridge.requestNativeMeshPermissions();
        if (cancelled) return;
        setNativeMeshReadiness(readiness);
        if (!readiness.permissionsGranted) throw new Error('permission');
      }
      readiness = await bridge.getNativeMeshReadiness();
      if (cancelled) return;
      setNativeMeshReadiness(readiness);
      if (!readiness.ready) {
        const reason: MeshDiagnosticReason = readiness.nearbyAvailable === false ? 'gms_missing'
          : !readiness.locationEnabled ? 'location_off'
          : !readiness.bluetoothEnabled ? 'bluetooth_off'
          : 'unknown';
        recordMeshDiagnostic({ event: 'radio_blocked', medium: 'nearby', result: 'blocked', reason });
        throw new Error(reason);
      }
      meshAuthPeersRef.current.clear();
      meshAuthSeenChallengesRef.current.clear();
      meshAuthSeenAcksRef.current.clear();
      meshAuthChallengeRef.current = null;
      nativeMeshAuthenticatedRef.current = 0;
      setNativeMeshPeers(0);
      const identity = stateRef.current?.identity;
      if (!identity) throw new Error('identity_missing');
      ensureAuthChallenge();
      const result = await bridge.startNativeMesh({
        serviceId: 'ir.pasargad.mesh.v1',
        mailbox: identity.mailboxTag,
      });
      if (cancelled) {
        await bridge.stopNativeMesh().catch(() => {});
        return;
      }
      setNativeMeshActive(true);
      setNativeMeshLifecycle('scanning');
      nativeMeshConnectedRef.current = result.connected || 0;
      setNativeMeshConnected(result.connected || 0);
      if ((result.connected || 0) > 0) {
        sendAuthChallenge();
        meshSync?.peerJoined();
      }
      result.frames?.forEach((frame) => readFrame(frame));
    };
    void startMesh().catch((error) => {
      if (cancelled) return;
      setNativeMeshActive(false);
      setNativeMeshLifecycle('error');
      const message = String(error instanceof Error ? error.message : error || '');
      if (message.includes('permission')) {
        recordMeshDiagnostic({ event: 'permission_blocked', medium: 'nearby', result: 'blocked', reason: 'permission' });
        notify('مجوز دستگاه‌های نزدیک داده نشد؛ برای تلاش دوباره از دکمهٔ بررسی مجدد استفاده کن.');
      } else if (message.includes('gms_missing')) {
        notify('این گوشی Google Play Services ندارد یا قدیمی است؛ برای ارتباط آفلاین از هات‌اسپات یا یک وای‌فای مشترک استفاده کن.');
      } else if (message.includes('location_off')) {
        notify('Location گوشی را روشن کن؛ اندروید بدون آن اجازهٔ پیدا کردن دستگاه‌های نزدیک را نمی‌دهد.');
      } else if (message.includes('bluetooth_off')) {
        notify('بلوتوث را روشن کن تا Mesh بتواند همتاهای نزدیک را پیدا کند.');
      } else {
        notify('شروع Mesh در اندروید خطا داد؛ برنامه را ببند و دوباره باز کن و اگر تکرار شد لاگ را بفرست.');
      }
    });
    return () => {
      cancelled = true;
      meshSync?.stop();
      meshSync = null;
      if (carryTimer !== null) window.clearTimeout(carryTimer);
      stopListening();
      stopErrors();
      stopPeerListening();
      stopDiagnostics();
      setNativeMeshActive(false);
      setNativeMeshPeers(0);
      setNativeMeshConnected(0);
      setNativeMeshDiscovered(0);
      nativeMeshConnectedRef.current = 0;
      nativeMeshAuthenticatedRef.current = 0;
      meshAuthPeersRef.current.clear();
      meshAuthChallengeRef.current = null;
      meshAuthSeenChallengesRef.current.clear();
      meshAuthSeenAcksRef.current.clear();
      setNativeMeshLifecycle('idle');
      const stopReason: MeshDiagnosticReason = !meshAppVisibleRef.current ? 'app_background'
        : meshLockedRef.current ? 'locked'
        : !meshOfflineModeRef.current ? 'network_online'
        : 'restart';
      recordMeshDiagnostic({ event: 'discovery_stopped', medium: 'nearby', result: 'info', reason: stopReason });
      void bridge.stopNativeMesh().catch(() => {});
    };
  }, [ingest, acceptReceipt, meshIdentityId, notify, offlineMeshMode, appVisible, locked, meshRetryKey, mergeQuietFeedPosts]);

  // Offline feed cache: while an internet route works, quietly keep the latest posts (and a few
  // small photos) of the followed Telegram channels, so they open offline and can be passed on
  // to nearby phones. Runs at most every PREFETCH_INTERVAL_MS; also on background service ticks.
  const feedPrefetchOnline = internetRouteCandidate && !offlineMeshMode;
  const feedCloudUrl = state?.settings?.cloudUrl;
  useEffect(() => {
    if (!meshIdentityId || locked || !feedPrefetchOnline) return;
    const signal = { cancelled: false };
    const run = () => {
      const current = stateRef.current;
      if (!current?.identity || signal.cancelled) return;
      const { url } = resolveCloud(current.settings || { cloudUrl: '', vapidKey: '' });
      const channels = channelsFromState(current);
      if (!url || !channels.length) return;
      void prefetchConnectFeeds({
        url,
        identity: current.identity,
        channels,
        signal,
        onChannel: (channel, posts) => { if (!signal.cancelled) mergeQuietFeedPosts(channel.id, posts); },
      }).catch(() => {});
    };
    const first = window.setTimeout(run, 8_000);
    const timer = window.setInterval(run, Math.max(60_000, Math.floor(PREFETCH_INTERVAL_MS / 3)));
    const stopTicks = onNative('tick', run);
    return () => {
      signal.cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
      stopTicks();
    };
  }, [meshIdentityId, locked, feedPrefetchOnline, feedCloudUrl, mergeQuietFeedPosts]);

  useEffect(() => {
    if (!meshIdentityId) {
      dtnRef.current = null;
      return;
    }
    const manager = new PersistentDtnManager();
    dtnRef.current = manager;
    const stopCounting = manager.subscribe(() => setOutboxWaiting(manager.getWaitingOutbox().length));
    void manager.hydrate();
    return () => {
      stopCounting();
      if (dtnRef.current === manager) dtnRef.current = null;
    };
  }, [meshIdentityId]);

  useEffect(() => {
    setMeshStatus(EMPTY_MESH);
    if (!meshIdentityId) { setMesh(null); return; }
    const local = new LanMesh({
      space: meshIdentityId,
      identity: () => stateRef.current?.identity?.id === meshIdentityId ? stateRef.current.identity : null,
      shouldForward: () => stateRef.current?.settings.meshForward !== false,
      getIceServers: async () => {
        const current = stateRef.current;
        if (!current?.identity || current.identity.id !== meshIdentityId) return [];
        const cloud = resolveCloud(current.settings || { cloudUrl: '', vapidKey: '' });
        return cloudTurnIceServers(cloud.url, current.identity);
      },
      onStatus: setMeshStatus,
      onItem: async (item) => {
        const current = stateRef.current;
        if (!current?.identity || current.identity.id !== meshIdentityId || meshRef.current !== local) return;
        if (item.kind === 'envelope') {
          const wire = await item.body.text();
          if (meshRef.current === local) ingest(wire, 'mesh');
        } else if (item.kind === 'asset') {
          logRoute('receive', 'mesh', 'delivered', 'file', { sizeBytes: item.bytes });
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
          logRoute('receive', 'mesh', 'delivered', 'ack');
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
          void showSystemNotification('کامنت جدید در ایرانیستاگرام', `${name}: ${comment.text.slice(0, 80)}`, { tag: eventId });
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
    if (!cur?.identity || !url || !navigator.onLine) {
      logRoute('send', 'worker', 'queued', 'text', { sizeBytes: wire.length });
      return;
    }
    try {
      const stored = await cloudStoreEnvelope(url, contact.ed25519Public, envelopeId, wire);
      logRoute('send', 'worker', stored ? 'delivered' : 'failed', 'text', { sizeBytes: wire.length, error: stored ? undefined : 'worker-rejected' });
      if (stored) void cloudNotifyPush(url, cur.identity, contact.ed25519Public);
    } catch (error) { logRoute('send', 'worker', 'failed', 'text', { sizeBytes: wire.length, error }); /* worker unavailable: live relay + LAN mesh keep working */ }
  }, []);

  /**
   * Sends every waiting direct message over each route that is open right now. Only the
   * recipient's signed receipt ends the retries; time spent without any route is not counted.
   */
  const flushOutbox = useCallback((routeOpened = false) => {
    const cur = stateRef.current;
    const dtn = dtnRef.current;
    if (!cur?.identity || !dtn) return;
    const internet = !cur.settings.meshOnly && cur.transport.online && cur.transport.relayEnabled && cur.transport.internetPermissionGranted;
    const bridge = nativeBridge();
    for (const record of routeOpened ? dtn.getWaitingOutbox() : dtn.getDueOutbox()) {
      if (bridge && nativeMeshActiveRef.current && nativeMeshConnectedRef.current > 0) {
        void bridge.sendNativeMesh({ payload: nativeEnvelopeFrame(record.wire, record.mailboxTag, record.createdAt) }).catch(() => {});
      }
      if (!internet) continue;
      const mqtt = Boolean(relayRef.current?.getSnapshot().connected && relayRef.current.publish(`${RELAY_PREFIX}/dm/${record.mailboxTag}`, record.wire));
      poolRef.current?.publish(record.id, record.mailboxTag, record.wire);
      const pool = Boolean(poolRef.current?.connectedCount());
      const contact = cur.contacts.find((item) => item.mailboxTag === record.mailboxTag);
      const { url } = resolveCloud(cur.settings);
      if (contact && url && !cloudStoredRef.current.has(record.id)) {
        cloudStoredRef.current.add(record.id);
        void cloudStoreEnvelope(url, contact.ed25519Public, record.id, record.wire)
          .then((stored) => { if (!stored) cloudStoredRef.current.delete(record.id); })
          .catch(() => { cloudStoredRef.current.delete(record.id); });
      }
      if (mqtt || pool) {
        logRoute('retry', mqtt ? 'mqtt' : 'nostr', 'relayed', 'text', { sizeBytes: record.wire.length, retryCount: record.retryCount });
        dtn.markOutboxAttempt(record.id, mqtt ? 'mqtt' : 'nostr', false, 'awaiting-signed-ack');
      }
    }
  }, []);

  const drainInbox = useCallback(async (loud = false) => {
    const cur = stateRef.current;
    const { url } = resolveCloud(cur?.settings || { cloudUrl: '', vapidKey: '' });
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
    const onServiceWorker = (event: MessageEvent) => { if (event.data?.type === 'INBOX_PULL') void drainInbox(false); };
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

  useIncomingAlerts(state, !locked, activeChatIdRef, appHiddenRef);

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

  // Use Capacitor's maintained Android back-button event. The previous custom
  // bridge is not bundled as a native Android plugin in this repository, so
  // listening only through onNative silently missed the hardware Back event.
  useEffect(() => {
    if (!isNativeApp()) return;
    let active = true;
    let removeListener: (() => void) | undefined;
    void CapacitorApp.addListener('backButton', () => {
      if (!handleBack()) void CapacitorApp.minimizeApp();
    }).then((listener) => {
      if (active) removeListener = () => { void listener.remove(); };
      else void listener.remove();
    }).catch(() => {});
    return () => { active = false; removeListener?.(); };
  }, [handleBack]);
  useEffect(() => onNative('appState', ({ active }) => {
    appHiddenRef.current = !active;
    if (active) { botPollRef.current(); void drainInbox(false); }
  }), [drainInbox]);
  // The keep-alive service ticks while hidden, because WebView timers are throttled.
  useEffect(() => onNative('tick', () => {
    botPollRef.current();
    void drainInbox(false);
    flushOutbox();
  }), [drainInbox, flushOutbox]);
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

  // Register the Android FCM token after the encrypted identity is unlocked.
  useEffect(() => {
    if (!isNativeApp() || !state?.identity) return;
    const identity = state.identity;
    if (!identity) return;
    const bridge = nativeBridge();
    const { url } = resolveCloud(state.settings || { cloudUrl: '', vapidKey: '' });
    if (!bridge || !url) return;
    let active = true;
    void (async () => {
      const result = await bridge.getFcmToken();
      if (active && result?.token) await cloudRegisterFcmToken(url, identity, result.token);
    })().catch(() => {});
    return () => { active = false; };
  }, [state?.identity?.ed25519Public, state?.settings?.cloudUrl]);

  const unreadTotal = state ? state.chats.reduce((sum, c) => sum + (c.id === activeChatId || !isJoined(c) ? 0 : c.unreadCount || 0), 0) : 0;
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

  const internetRelays = Boolean(state?.identity && internetRouteCandidate && !locked && !state.settings.meshOnly
    && state.transport.online && state.transport.relayEnabled && state.transport.internetPermissionGranted);
  const poolKey = (state?.relays || []).filter((relay) => relay.enabled && (relay.kind === 'nostr-relay' || relay.kind === 'personal-relay'))
    .map((relay) => `${relay.kind === 'personal-relay' ? 1 : 0}${relay.url}`).join('|');
  const tagsKey = state ? mailboxTags(state).join('|') : '';
  const poolLive = poolStatus.filter((relay) => relay.connected).length;

  useEffect(() => {
    if (!internetRelays) return;
    const pool = new NostrRelayPool({
      onStatus: setPoolStatus,
      onAccepted: (_key, relayUrl) => logRoute('send', 'nostr', 'relayed', 'text', { relayLabel: relayUrl }),
      onEnvelope: (_tag, payload, relayUrl) => {
        if (payload.startsWith(ACK_PREFIX)) {
          try { acceptReceipt(JSON.parse(payload.slice(ACK_PREFIX.length))); } catch { /* malformed receipt */ }
          return;
        }
        if (!payload.startsWith('GEREH1:')) return;
        logRoute('receive', 'nostr', 'relayed', 'text', { sizeBytes: payload.length, relayLabel: relayUrl });
        ingestLatestRef.current(payload, 'relay');
      },
    });
    poolRef.current = pool;
    pool.connect();
    return () => {
      pool.close();
      if (poolRef.current === pool) poolRef.current = null;
      setPoolStatus([]);
    };
  }, [internetRelays, meshIdentityId, acceptReceipt]);

  useEffect(() => {
    poolRef.current?.subscribeTags(tagsKey ? tagsKey.split('|') : []);
    poolRef.current?.setRelays(poolKey ? poolKey.split('|').map((item) => ({ url: item.slice(1), personal: item[0] === '1' })) : []);
  }, [internetRelays, meshIdentityId, acceptReceipt, tagsKey, poolKey]);

  // A route just opened (relay, internet or nearby phone): send everything that waited.
  useEffect(() => {
    if (!meshIdentityId) return;
    const timer = window.setTimeout(() => flushOutbox(true), 700);
    return () => window.clearTimeout(timer);
  }, [flushOutbox, meshIdentityId, nativeMeshActive, nativeMeshConnected, nativeMeshPeers, relayStatus.connected, poolLive > 0]);
  useEffect(() => {
    if (!meshIdentityId) return;
    const timer = window.setInterval(() => flushOutbox(), 20_000);
    return () => window.clearInterval(timer);
  }, [flushOutbox, meshIdentityId]);

  const mqttEnabled = Boolean(
    state?.identity && internetRouteCandidate &&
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
  const brokerKeyRef = useRef('');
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
      relayRef.current?.close();
      relayRef.current = null;
      setRelayStatus(EMPTY_RELAY);
      return;
    }
    if (relayRef.current && brokerKeyRef.current !== brokerKey) {
      relayRef.current.close();
      relayRef.current = null;
    }
    brokerKeyRef.current = brokerKey;
    if (!relayRef.current) {
      relayRef.current = new PublicMqttRelay(
        {
          onStatus: setRelayStatus,
          onMessage: (topic, payload, relayUrl) => {
            logRoute('receive', 'mqtt', 'relayed', isCyrusNetTopic(topic) ? 'social' : topic.includes('/ack/') ? 'ack' : 'unknown', { sizeBytes: payload.length, relayLabel: relayUrl });
            // 0. Global Cyrus feed (reels, likes, comments, moderation, reel media)
            if (isCyrusNetTopic(topic)) {
              netRef.current?.handleMessage(topic, payload);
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
            if (topic.includes('/ack/')) {
              if (!payload.startsWith(ACK_PREFIX)) return markDelivered(payload.trim());
              try { acceptReceipt(JSON.parse(payload.slice(ACK_PREFIX.length))); } catch { /* malformed receipt */ }
              return;
            }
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
  }, [mqttEnabled, brokerKey, locked, markDelivered, acceptReceipt, ingest]);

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
      relayRef.current?.close();
      relayRef.current = null;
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
      setNearby((prev) => prev.filter((p) => p.seenAt > Date.now() - 12_000));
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
    // The owner explicitly requested a destructive lock policy: any failed
    // unlock attempt wipes this installation's Pasargad-local data.
    if (!loaded) {
      wipeAll();
      return false;
    }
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
    void clearFeedCache();
    // This WebView origin is dedicated to Pasargad; clear its cached contacts,
    // channel snapshots, bot offsets, app preferences and other local metadata.
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* storage may be restricted */ }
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
    if (activeChatIdRef.current && activeChatIdRef.current !== chatId) {
      purgeReadPrivateChat(activeChatIdRef.current);
    }
    setSection('chats');
    setActiveChatId(chatId);
    setMobileShowChat(true);
    const selected = stateRef.current?.chats.find((chat) => chat.id === chatId);
    if (selected?.connectChannelId) {
      // Refresh exact Telegram media when the channel is opened. If the live
      // relay is older, the cached snapshot remains available as fallback.
      window.setTimeout(() => { void refreshConnectChannel(selected.connectChannelId!).catch(() => {}); }, 0);
    }
    const previousId = activeChatIdRef.current;
    setState((prev) => {
      if (!prev) return prev;
      // Telegram-style: a channel/group opened only as a preview disappears once you leave it without joining.
      const dropPreview = previousId && previousId !== chatId
        && prev.chats.some((c) => c.id === previousId && !isJoined(c));
      const chats = prev.chats
        .filter((c) => !(dropPreview && c.id === previousId))
        .map((c) => (c.id === chatId ? { ...c, unreadCount: 0 } : c));
      if (!dropPreview || !previousId) return { ...prev, chats };
      const messages = { ...prev.messages };
      delete messages[previousId];
      return { ...prev, chats, messages };
    });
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
    const payloadKind: RoutePayloadKind = asset ? 'file' : 'text';
    let createdAt = Date.now();
    if (topic.includes('/dm/')) {
      const record = dtnRef.current?.enqueueOutbox({
        envelopeId: proof.envelopeId,
        mailboxTag: proof.mailboxTag,
        wire: proof.wirePacket,
        policy: 'keep-until-ack',
      });
      createdAt = record?.createdAt ?? createdAt;
    }
    const bridge = nativeBridge();
    if (bridge && !asset && nativeMeshActiveRef.current && nativeMeshConnectedRef.current > 0) {
      void bridge.sendNativeMesh({
        payload: nativeEnvelopeFrame(proof.wirePacket, proof.mailboxTag, createdAt),
      }).then(({ peers }) => logRoute('send', 'bluetooth', peers ? 'relayed' : 'queued', payloadKind, { sizeBytes: proof.wirePacket.length })).catch((error) => logRoute('send', 'bluetooth', 'failed', payloadKind, { sizeBytes: proof.wirePacket.length, error }));
    }
    const local = meshRef.current;
    if (local) {
      void (async () => {
        await local.publish(await makeMeshItem('envelope', new Blob([proof.wirePacket])));
        if (asset) {
          await local.publish({ ...asset, expiresAt: Date.now() + MESH_LIFETIME, keep: true, private: false });
          setAssetVersion((n) => n + 1);
        }
      })().then(() => logRoute('send', 'mesh', 'queued', payloadKind, { sizeBytes: proof.wirePacket.length })).catch((error) => { logRoute('send', 'mesh', 'failed', payloadKind, { sizeBytes: proof.wirePacket.length, error }); notify('ثبت در صف محلی انجام نشد. فضای ذخیره‌سازی را بررسی کنید.'); });
    }
    if (!asset) {
      depositToBlindRelay({ id: proof.envelopeId, mailboxTag: proof.mailboxTag,
        relayId: 'relay-local-blind', wire: proof.wirePacket, previewHex: proof.ciphertextPreviewHex });
      busRef.current?.broadcastEnvelope(proof.envelopeId, proof.mailboxTag, proof.wirePacket, 'nearby');
    }
    if (!localOnly) {
      poolRef.current?.publish(proof.envelopeId, proof.mailboxTag, proof.wirePacket);
      const attempts = relayRef.current?.publishDetailed(topic, proof.wirePacket) || [];
      if (attempts.length === 0) logRoute('send', 'mqtt', 'failed', payloadKind, { sizeBytes: proof.wirePacket.length, error: 'relay-unavailable' });
      for (const attempt of attempts) logRoute('send', 'mqtt', attempt.sent ? 'relayed' : 'failed', payloadKind, { sizeBytes: proof.wirePacket.length, error: attempt.error, relayLabel: attempt.relayUrl });
    } else {
      logRoute('send', 'dtn', 'queued', payloadKind, { sizeBytes: proof.wirePacket.length, queueDepth: dtnRef.current?.listOutbox().length });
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

  const resolveLargePreview = async (media: MediaAttachment): Promise<string | null> => {
    const local = meshRef.current;
    if (!local || !media.transfer) return null;
    try {
      const item = await local.storage.get(media.transfer.id);
      if (!item) return null;
      const blob = await openAsset(item, media.transfer, media.mimeType);
      return URL.createObjectURL(blob);
    } catch {
      return null;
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

  /** Offline help guide: answered on this device from the built-in knowledge base, no network. */
  const sendToHelp = async (payload: { text: string; media?: MediaAttachment }) => {
    const current = stateRef.current;
    if (!current) return false;
    const question = payload.text.trim();
    const outgoing = { ...helpMessage(payload.text, true), ...(payload.media ? { media: payload.media } : {}) };
    commit(appendChatMessage(current, HELP_CHAT_ID, outgoing, true));
    const answer = answerHelpQuestion(question || (payload.media ? '[پیوست]' : ''));
    setHelpBusy(true);
    await new Promise((resolve) => window.setTimeout(resolve, helpTypingDelay(answer)));
    setHelpBusy(false);
    const latest = stateRef.current;
    if (!latest) return true;
    const viewing = activeChatIdRef.current === HELP_CHAT_ID && !appHiddenRef.current && document.visibilityState === 'visible';
    commit(appendChatMessage(latest, HELP_CHAT_ID, helpMessage(answer, false), viewing));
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

  const sendMessage = async (payload: { text: string; media?: MediaAttachment; replyTo?: MessageReplyRef; asset?: MeshItem }, targetChatId?: string) => {
    const chatId = targetChatId || activeChatIdRef.current;
    const botStart = stateRef.current;
    const botChat = botStart?.chats.find((c) => c.id === chatId);
    if (botChat?.helpAgent) return sendToHelp(payload);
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
      autoDraftModeration: false,
      intervalMs: 5 * 60_000,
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
    const alreadyMember = invite.members.some((m) => m.id === me.id);
    const chat: Chat = {
      id: invite.groupId,
      kind: 'group',
      title: invite.title,
      description: invite.description,
      avatarColor: invite.avatarColor || pickAvatarColor(invite.groupId),
      avatarUrl: invite.avatarUrl,
      senderKey: invite.senderKey,
      members: invite.members,
      inviteApproval: invite.inviteApproval,
      isOwner: false,
      // Opened from a link: preview first, the «عضویت در گروه» button joins.
      joined: alreadyMember ? undefined : false,
      unreadCount: 0,
      lastMessageAt: Date.now(),
    };
    setState((prev) =>
      prev ? { ...prev, chats: [chat, ...prev.chats], messages: { ...prev.messages, [chat.id]: [] } } : prev
    );
    setAddContactOpen(false);
    selectChat(chat.id);
    notify(alreadyMember ? `گروه «${invite.title}» باز شد.` : `برای پیوستن به گروه «${invite.title}» دکمهٔ «عضویت» را بزنید.`);
    window.setTimeout(() => syncRelay(false), 150);
    window.setTimeout(() => { void syncMembership(); }, 300);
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
      // Opened from a link: preview the posts first, the «عضویت در کانال» button subscribes.
      joined: false,
      unreadCount: 0,
      lastMessageAt: Date.now(),
    };
    setState((prev) =>
      prev ? { ...prev, chats: [chat, ...prev.chats], messages: { ...prev.messages, [chat.id]: [] } } : prev
    );
    setAddContactOpen(false);
    selectChat(chat.id);
    notify(`برای مشترک شدن در کانال «${invite.title}» دکمهٔ «عضویت» را بزنید.`);
    window.setTimeout(() => syncRelay(false), 150);
    window.setTimeout(() => { void syncMembership(); }, 300);
  };

  /** «عضویت» button: become a member of a previewed channel/group and count +1. */
  const joinChat = (chatId: string) => {
    const cur = stateRef.current;
    const me = cur?.identity;
    const target = cur?.chats.find((c) => c.id === chatId);
    if (!cur || !me || !target || isJoined(target)) return;
    const now = Date.now();
    const joinedChat: Chat = target.kind === 'group'
      ? {
          ...target,
          joined: true,
          members: (target.members || []).some((m) => m.id === me.id)
            ? target.members
            : [
                ...(target.members || []),
                {
                  id: me.id,
                  displayName: me.displayName,
                  handle: me.handle,
                  avatarColor: me.avatarColor,
                  avatarUrl: me.avatarUrl,
                  ed25519Public: me.ed25519Public,
                  x25519Public: me.x25519Public,
                  role: 'member' as const,
                  joinedAt: now,
                },
              ],
          memberCount: target.memberCount !== undefined ? target.memberCount + 1 : undefined,
          lastMessageAt: Math.max(target.lastMessageAt, now),
        }
      : {
          ...target,
          joined: true,
          estimatedSubscribers: (target.estimatedSubscribers || 0) + 1,
          lastMessageAt: Math.max(target.lastMessageAt, now),
        };
    const nextState = { ...cur, chats: cur.chats.map((c) => (c.id === chatId ? joinedChat : c)) };
    stateRef.current = nextState;
    setState(nextState);
    if (isMembershipChat(joinedChat)) {
      queueMembership(membershipTarget(joinedChat), 'subscribe');
      void syncMembership();
    }
    notify(target.kind === 'group' ? `به گروه «${target.title}» پیوستید.` : `عضو کانال «${target.title}» شدید.`);
    window.setTimeout(() => syncRelay(false), 150);
  };

  /** Leaving (or deleting) an own channel/group takes this device's key off the counter. */
  const recordLeave = (chatId: string) => {
    const target = stateRef.current?.chats.find((c) => c.id === chatId);
    if (!target || !isMembershipChat(target) || !isJoined(target)) return;
    queueMembership(membershipTarget(target), 'unsubscribe');
    void syncMembership();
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
            membersLabel: memberCountLabel(target),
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

  /**
   * Test "second phone" inside the same app window. A new tab (window.open) does not work
   * in the Android WebView, so the window reloads itself with the isolated flag: the second
   * phone keeps its own vault in sessionStorage and the first phone's vault is never touched.
   */
  const openSecondDevice = () => {
    if (isolatedMode) {
      setAddContactTab('nearby');
      setAddContactOpen(true);
      return;
    }
    const cur = stateRef.current;
    if (cur?.identity && !locked) {
      try { saveVault(cur, passcodeRef.current); } catch { /* best effort */ }
    }
    suspendVaultWrites();
    enableIsolatedDeviceTab();
    window.location.replace(`${window.location.pathname}?device=2`);
  };

  const returnToFirstDevice = () => {
    const cur = stateRef.current;
    if (cur?.identity && !locked) {
      try { saveVault(cur, passcodeRef.current); } catch { /* best effort */ }
    }
    disableIsolatedDeviceTab();
    window.location.replace(window.location.pathname);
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
  useEffect(() => {
    const current = stateRef.current;
    if (!current?.identity || locked) return;
    const next = ensureHelpChat(ensureAiChat(ensureBotChats(current)));
    if (next !== current) {
      stateRef.current = next;
      setState(next);
    }
  }, [locked, state?.identity?.id, state?.chats]);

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
    if (section !== 'cyrus' || !state?.identity) return;
    const { url } = resolveCloud(state.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) return;
    let cancelled = false;
    let inFlight = false;
    const syncPublicReels = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        // Do not gate the public feed on navigator.onLine: Android WebView can
        // report stale offline while the configured Cloudflare route is usable.
        const records = await cloudListReels(url, 50);
        if (!cancelled && records.length) {
          setCyrusRecords((prev) => mergeCyrusRecords(prev, records));
        }
      } catch {
        // Keep the locally cached feed visible; the next scheduled attempt retries.
      } finally {
        inFlight = false;
      }
    };
    void syncPublicReels();
    // Retry missed public posts while the feed is open, and refresh immediately on resume.
    const timer = window.setInterval(() => { void syncPublicReels(); }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncPublicReels();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [section, state?.identity?.id, state?.settings?.cloudUrl]);

  // Pull channel packets missed while MQTT was unavailable. Each packet is still
  // verified by ingest/verifyChannelPost before it can enter the local state.
  useEffect(() => {
    if (!state?.identity || !navigator.onLine || locked) return;
    const channels = state.chats.filter((chat) => chat.kind === 'channel' && chat.channelId);
    if (!channels.length) return;
    const { url } = resolveCloud(state.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) return;
    let cancelled = false;
    const sync = async () => {
      for (const chat of channels) {
        if (cancelled || !chat.channelId) continue;
        const messages = await cloudListChannelMessages(url, chat.channelId, 100);
        if (cancelled) return;
        for (const message of [...messages].reverse()) ingest(message.wire, 'relay'); // oldest first
      }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), 45_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [ingest, locked, state?.identity, state?.chats, state?.settings?.cloudUrl]);

  // Deduplicated member/subscriber counts for own channels and groups, kept on the
  // content-blind worker. Also sends queued joins/leaves made while offline and
  // registers members who joined before the counter existed.
  const syncMembership = useCallback(async () => {
    const cur = stateRef.current;
    if (!cur?.identity || cur.settings.meshOnly || !navigator.onLine) return;
    const { url } = resolveCloud(cur.settings);
    if (!url) return;
    for (const chat of cur.chats) {
      if (!isMembershipChat(chat) || !isJoined(chat) || chat.membershipSyncedAt) continue;
      const target = membershipTarget(chat);
      if (!pendingMembership(target)) queueMembership(target, 'subscribe');
    }
    const flushed = await flushMembershipQueue(url, cur.identity);
    const targets = (stateRef.current?.chats || []).filter(isMembershipChat).map(membershipTarget);
    const read = await fetchMembershipCounts(url, targets.filter((t) => !(t in flushed.counts)));
    const counts: Record<string, number> = { ...read, ...flushed.counts };
    const confirmed = new Set(flushed.subscribed);
    if (!Object.keys(counts).length && !confirmed.size) return;
    const now = Date.now();
    setState((prev) => {
      if (!prev) return prev;
      let changed = false;
      const chats = prev.chats.map((chat) => {
        if (!isMembershipChat(chat)) return chat;
        const target = membershipTarget(chat);
        let next = chat;
        if (confirmed.has(target) && isJoined(chat)) next = { ...next, membershipSyncedAt: now };
        const counted = counts[target];
        // 0 means nobody has reached the counter yet (older app versions): keep the local estimate.
        if (typeof counted === 'number' && counted > 0) {
          const mineMissing = isJoined(chat) && pendingMembership(target) === 'subscribe' ? 1 : 0;
          next = withCount(next, counted + mineMissing, now);
        }
        if (next !== chat) changed = true;
        return next;
      });
      if (!changed) return prev;
      const nextState = { ...prev, chats };
      stateRef.current = nextState;
      return nextState;
    });
  }, []);

  useEffect(() => {
    if (!state?.identity || locked) return;
    void syncMembership();
    const timer = window.setInterval(() => void syncMembership(), 5 * 60_000);
    const onOnline = () => { void syncMembership(); };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [locked, state?.identity?.id, state?.settings?.cloudUrl, activeChatId, syncMembership]);

  const identity = state?.identity;
  if (locked) return <LockScreen onUnlock={unlock} onWipe={wipeAll} />;
  if (!state || !identity) return <Onboarding isolatedMode={isolatedMode} onComplete={completeOnboarding} />;

  const myInvite = buildContactInvite(identity);
  const myShortCode = myInvite.code;
  const myCompactCard = myInvite.payload;
  const myShortLink = myInvite.linkUrl;
  const connectedMesh = meshStatus.peers.filter((peer) => peer.state === 'connected').length;
  // A usable app relay is stronger evidence than stale navigator.onLine=false from Android WebView.
  const displayTransport = {
    ...state.transport,
    online: state.transport.online && !state.settings.meshOnly && (browserOnline || hasUsableAppRoute),
  };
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
    if (activeChatIdRef.current) purgeReadPrivateChat(activeChatIdRef.current);
    setSettingsOpen(false);
    setSection('chats');
    setActiveChatId(botChatId(platform));
    setMobileShowChat(true);
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState({ pasargadGuard: false }, '', url);
  };

  const addTelegramChannelFromRoutes = async (username: string) => {
    const cur = stateRef.current;
    if (!cur?.identity) return;
    const { url } = resolveCloud(cur.settings || { cloudUrl: '', vapidKey: '' });
    if (!url) {
      notify('رلهٔ Connect تنظیم نشده است.');
      return;
    }
    try {
      await connectAddChannel(url, cur.identity, username);
      const snapshot = await connectListSnapshot(url);
      applyConnectSnapshot(snapshot.channels, snapshot.posts);
      navigate('chats');
      notify(`کانال @${username} به گفتگوها اضافه شد.`);
    } catch (e) {
      notify((e as Error).message || 'افزودن کانال انجام نشد.');
    }
  };

  const handleDeleteContact = (contactId: string) => {
    const dmChatId = `dm-${contactId}`;
    setState((prev) => {
      if (!prev) return prev;
      const targetContact = prev.contacts.find((contact) => contact.id === contactId);
      const messages = { ...prev.messages };
      delete messages[dmChatId];
      const next = {
        ...prev,
        contacts: prev.contacts.filter((contact) => contact.id !== contactId),
        chats: prev.chats.filter((chat) => chat.id !== dmChatId && chat.contactId !== contactId),
        messages,
        removedChatIds: Array.from(new Set([...(prev.removedChatIds || []), dmChatId])),
      };
      stateRef.current = next;
      if (targetContact) notify(`مخاطب «${targetContact.displayName}» از فهرست این دستگاه حذف شد.`);
      return next;
    });
    if (activeChatId === dmChatId) {
      setActiveChatId(null);
      setMobileShowChat(false);
    }
  };

  const handleRemoveChatFromList = (chatId: string) => {
    if (PROTECTED_CHAT_IDS.includes(chatId)) {
      notify('این کانال رسمی پاسارگاد قابل حذف نیست.');
      return;
    }
    recordLeave(chatId);
    const target = stateRef.current?.chats.find((chat) => chat.id === chatId);
    let nextActiveId: string | null = null;
    setState((prev) => {
      if (!prev) return prev;
      const messages = { ...prev.messages };
      delete messages[chatId];
      const chats = prev.chats.filter((chat) => chat.id !== chatId);
      nextActiveId = chats[0]?.id || null;
      const next = {
        ...prev,
        chats,
        messages,
        removedChatIds: Array.from(new Set([...(prev.removedChatIds || []), chatId])),
      };
      stateRef.current = next;
      return next;
    });
    setActiveChatId((current) => current === chatId ? nextActiveId : current);
    setMobileShowChat(false);
    notify(target?.kind === 'channel'
      ? (target.isOwner ? `کانال «${target.title}» از فهرست این دستگاه حذف شد.` : `کانال «${target.title}» از فهرست این دستگاه برداشته شد.`)
      : target?.kind === 'group'
        ? (target.isOwner ? `گروه «${target.title}» از فهرست این دستگاه حذف شد.` : `گروه «${target.title}» از فهرست این دستگاه برداشته شد.`)
        : 'گفتگو از فهرست این دستگاه حذف شد.');
  };

  const navigate = (target: 'chats' | 'cyrus' | 'connect' | 'routes' | 'studio') => {
    if (target !== 'chats' && mobileShowChat) purgeReadPrivateChat(activeChatIdRef.current);
    setSection(target);
    if (target !== 'chats') setMobileShowChat(false);
    setContactsOpen(false);
    setSettingsOpen(false);
    if (target === 'chats') { setMobileShowChat(false); setCyrusTarget(undefined); }
    const url = new URL(window.location.href);
    url.hash = target === 'cyrus' ? 'cyrus' : target === 'connect' ? 'connect' : target === 'routes' ? 'routes' : '';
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
      if (cur?.identity && url && cur.settings.cloudUploadReels !== false && (navigator.onLine || cloudReachable || relayStatus.connected)) {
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
      {isolatedMode && section !== 'chats' && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-[55] px-3 py-1.5 rounded-full shadow-md flex items-center gap-2 text-[11px] font-medium"
          style={{ top: 'calc(env(safe-area-inset-top) + 6px)', backgroundColor: 'var(--tg-accent-soft)', color: 'var(--tg-accent)' }}
        >
          <span>گوشی دوم</span>
          <button type="button" onClick={returnToFirstDevice} className="font-bold underline cursor-pointer">
            بازگشت به گوشی اول
          </button>
        </div>
      )}
      <header className={`pas-topbar ${mobileShowChat && section === 'chats' ? 'hidden md:flex' : 'flex'}`}>
        <button type="button" className="pas-brand-button" onClick={() => navigate('chats')}>
          <BrandLogo src={state.settings.artwork?.logo} size={41} />
          <span><strong>پاسارگاد</strong><small dir="ltr">PASARGAD</small></span>
        </button>
        <nav className="pas-desktop-nav" aria-label="بخش‌های پاسارگاد">
          <button type="button" className={section === 'chats' ? 'is-active' : ''} onClick={() => navigate('chats')}><MessageCircle size={17} /> گفتگوها</button>
              <button type="button" className={section === 'cyrus' ? 'is-active' : ''} onClick={() => navigate('cyrus')}><Film size={17} /> ایرانیستاگرام</button>
              <button type="button" className={section === 'connect' ? 'is-active' : ''} onClick={() => navigate('connect')}><Radio size={17} /> Connect</button>
              <button type="button" className={section === 'routes' ? 'is-active' : ''} onClick={() => navigate('routes')}><Globe2 size={17} /> مسیرهای تلگرام</button>
              <button type="button" className={section === 'studio' ? 'is-active' : ''} onClick={() => navigate('studio')}><Clapperboard size={17} /> استودیو</button>
        </nav>
        <div className="pas-top-actions">
          <button type="button" className="pas-mesh-button relay-button" onClick={() => setRelayHubOpen(true)} aria-label="رله‌ها"><Server size={16} /><span>رله‌ها</span><i className={`pas-live-dot ${poolLive || relayStatus.connected ? 'is-live' : ''}`} /></button>
          <button type="button" className="pas-mesh-button" onClick={() => setMeshOpen(true)} aria-label="شبکه مش"><Network size={17} /><span>شبکهٔ مش</span><i className={`pas-live-dot ${connectedMesh ? 'is-live' : ''}`} /></button>
          <button type="button" className="pas-me" aria-label="پروفایل و لینک دعوت" onClick={() => setIdentityOpen(true)}>{identity.avatarUrl ? <img src={identity.avatarUrl} alt="" /> : <span>{identity.displayName.slice(0, 1)}</span>}</button>
        </div>
      </header>
      {section === 'studio' ? <CreatorStudioPanel notify={notify} onOpenReels={() => navigate('cyrus')} /> : section === 'routes' ? <TelegramRoutesPanel
        settings={state.settings}
        relayLive={relayStatus.connected}
        onAddTelegramChannel={(username) => { void addTelegramChannelFromRoutes(username); }}
        notify={notify}
      /> : section === 'connect' ? <ConnectPanel
        identity={identity}
        settings={state.settings}
        ownedChannels={channelsFromState(state)}
        notify={notify}
        onSnapshot={applyConnectSnapshot}
        onAdded={() => navigate('chats')}
      /> : section === 'cyrus' ? (
        <CyrusHome cloudUrl={resolveCloud(state.settings).url} identity={identity} library={state.cyrus || EMPTY_CYRUS} records={cyrusRecords} mesh={mesh}
          netRef={netRef} relayLive={relayStatus.connected} blocked={state.blocked || []}
          moderation={state.moderation} owner={moderator} onBlock={cyrusBlock} onReport={cyrusReport}
          onModerate={cyrusModerate} assetVersion={assetVersion} target={cyrusTarget} connected={connectedMesh}
          onLibrary={updateCyrus} onRecord={publishCyrus} onMesh={() => setMeshOpen(true)} notify={notify}
          chats={state.chats} contacts={state.contacts}
          messages={state.messages}
          unreadDmCount={state.chats.reduce((sum, chat) => sum + (chat.kind === 'direct' ? (chat.unreadCount || 0) : 0), 0)}
          onOpenChat={(chatId) => selectChat(chatId)}
          onSendDirectToChat={(chatId, payload) => sendMessage(payload, chatId)}
          onMessageAuthor={async (authorPubKey, initialText) => {
            const contact = state.contacts.find((entry) => entry.ed25519Public === authorPubKey);
            if (!contact) return false;
            const chatId = `dm-${contact.id}`;
            selectChat(chatId);
            if (initialText?.trim()) await sendMessage({ text: initialText }, chatId);
            return true;
          }}
          onOpenMessenger={() => navigate('chats')} />
      ) : <div className={`pas-workspace ${mobileShowChat ? 'pas-list-hidden' : ''}`}>
      <div className={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full md:w-auto h-full shrink-0`}>
        <Sidebar
          chats={state.chats.filter((c) => isJoined(c) || c.id === activeChatId)}
          contacts={state.contacts}
          messages={state.messages}
          activeChatId={activeChatId}
          transport={displayTransport}
          relayLive={relayStatus.connected}
          compact={state.settings.compactChats}
          duplicateTabDetected={dupDetected}
          isolatedMode={isolatedMode}
          onSelectChat={selectChat}
          onDeleteChat={(cid) => {
            if (PROTECTED_CHAT_IDS.includes(cid)) {
              notify('این کانال رسمی پاسارگاد قابل حذف نیست.');
              return;
            }
            recordLeave(cid);
            setState((prev) => {
              if (!prev) return prev;
              const messages = { ...prev.messages };
              delete messages[cid];
              const removedChatIds = Array.from(new Set([...(prev.removedChatIds || []), cid]));
              return { ...prev, chats: prev.chats.filter((c) => c.id !== cid), messages, removedChatIds };
            });
            setActiveChatId((current) => {
              if (current !== cid) return current;
              return state.chats.find((c) => c.id !== cid)?.id || null;
            });
            setMobileShowChat(false);
            notify('گفتگو از فهرست پیام‌ها حذف شد.');
          }}
          onOpenDrawer={() => setDrawerOpen(true)}
          onOpenAddContact={() => {
            setAddContactTab('code');
            setAddContactOpen(true);
          }}
          onOpenCreateGroup={() => setCreateMode('group')}
          onOpenCreateChannel={() => setCreateMode('channel')}
          onSwitchToSecondDevice={switchToSecondDeviceHere}
          onReturnToFirstDevice={returnToFirstDevice}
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
              label: 'ایرانیستاگرام',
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
          onResolveLarge={resolveLargePreview}
          textSize={state.settings.textSize}
          isPeerTyping={(aiBusy && Boolean(activeChat?.aiAssistant)) || (helpBusy && Boolean(activeChat?.helpAgent))}
          onBack={closeChat}
          onSendMessage={sendMessage}
          onRefreshChannel={refreshConnectChannel}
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
          onRemoveChat={(cid) => {
            const target = stateRef.current?.chats.find((item) => item.id === cid);
            if (target?.contactId) handleDeleteContact(target.contactId);
            else handleRemoveChatFromList(cid);
          }}
          onPreviewImage={(media, caption) => setLightbox({ media, caption })}
          onJoinInvite={(raw) => {
            void joinByPayload(raw);
          }}
          onJoinChat={joinChat}
          onNotify={notify}
        />

        <ChatInfoDrawer
          open={infoOpen}
          identity={identity}
          chat={activeChat}
          contact={activeContact}
          allContacts={state.contacts}
          onClose={() => setInfoOpen(false)}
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
          onDeleteChat={(cid) => {
            if (PROTECTED_CHAT_IDS.includes(cid)) {
              notify('این کانال رسمی پاسارگاد قابل حذف نیست.');
              return;
            }
            recordLeave(cid);
            setState((prev) => {
              if (!prev) return prev;
              const messages = { ...prev.messages };
              delete messages[cid];
              const removedChatIds = Array.from(new Set([...(prev.removedChatIds || []), cid]));
              return { ...prev, chats: prev.chats.filter((c) => c.id !== cid), messages, removedChatIds };
            });
            setActiveChatId(state.chats.find((c) => c.id !== cid)?.id || null);
            notify('گفتگو حذف شد.');
          }}
          contactInvites={(activeChat ? state.messages[activeChat.id] || [] : [])
            .map((m) => m.invite)
            .filter((x): x is NonNullable<typeof x> => Boolean(x))}
          onJoinInviteCard={(raw) => {
            void joinByPayload(raw);
          }}
          onJoinChat={joinChat}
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
        onLockNow={() => {
          passcodeRef.current = undefined;
          setLocked(true);
          setState(null);
        }}
        onOpenRelays={() => setRelayHubOpen(true)}
        onOpenStudio={() => navigate('studio')}
        onOpenHelp={() => setHelpContact('help')}
        onOpenContact={() => setHelpContact('contact')}
      />

      <ContactsModal
        open={contactsOpen}
        contacts={state.contacts}
        chats={state.chats}
        onExportBackup={() => {
          const passphrase = window.prompt('برای رمزگذاری فایل مخاطبین، یک رمز حداقل ۸ نویسه‌ای وارد کنید:');
          if (!passphrase) return;
          if (passphrase.trim().length < 8) { notify('رمز پشتیبان باید حداقل ۸ نویسه باشد.'); return; }
          const confirmation = window.prompt('برای تأیید، همان رمز پشتیبان را دوباره وارد کنید:');
          if (confirmation !== passphrase) { notify('تأیید رمز یکسان نیست؛ پشتیبان ساخته نشد.'); return; }
          try {
            const backup = exportEncryptedContactsBackup(state.contacts, state.phoneBook, passphrase);
            const blob = new Blob([backup], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `pasargad-contacts-${new Date().toISOString().slice(0, 10)}.pguard.json`;
            anchor.click();
            URL.revokeObjectURL(url);
            notify(`پشتیبان رمزگذاری‌شدهٔ ${state.contacts.length} مخاطب و ${state.phoneBook.length} شماره ساخته شد.`);
          } catch (error) {
            notify(error instanceof Error ? error.message : 'ساخت فایل پشتیبان انجام نشد.');
          }
        }}
        onImportBackup={(file) => {
          void (async () => {
            if (file.size > 5 * 1024 * 1024) { notify('حجم فایل پشتیبان بیش از ۵ مگابایت است.'); return; }
            const passphrase = window.prompt('رمز پشتیبانی را که هنگام ساخت فایل انتخاب کرده‌اید وارد کنید:');
            if (!passphrase) return;
            try {
              const backup = importEncryptedContactsBackup(await file.text(), passphrase);
              setState((prev) => {
                if (!prev) return prev;
                const contactsById = new Map(prev.contacts.map((contact) => [contact.id, contact]));
                for (const contact of backup.contacts) contactsById.set(contact.id, contact);
                const phoneBookById = new Map(prev.phoneBook.map((entry) => [entry.id, entry]));
                for (const entry of backup.phoneBook) phoneBookById.set(entry.id, entry);
                return { ...prev, contacts: [...contactsById.values()], phoneBook: [...phoneBookById.values()] };
              });
              notify(`بازیابی انجام شد: ${backup.contacts.length} مخاطب و ${backup.phoneBook.length} شماره بررسی و ادغام شد. گفتگوها و پیام‌ها تغییر نکردند.`);
            } catch (error) {
              notify(error instanceof Error ? error.message : 'بازیابی مخاطبین انجام نشد.');
            }
          })();
        }}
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
                    ...(patch.displayName ? { handle: makeHandle(patch.displayName, prev.identity.id) } : {}),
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
        onOpenSecondDevice={openSecondDevice}
        isolatedMode={isolatedMode}
        onReturnToFirstDevice={returnToFirstDevice}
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

      <HelpContactModal mode={helpContact} onClose={() => setHelpContact(null)} identity={identity} cloudUrl={resolveCloud(state.settings).url} onRestoreIdentity={completeOnboarding} />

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
        nativeActive={nativeMeshActive}
        nativePeers={nativeMeshPeers}
        nativeDiscovered={nativeMeshDiscovered}
        nativeConnected={nativeMeshConnected}
        nativeLifecycle={nativeMeshLifecycle}
        nativeReadiness={nativeMeshReadiness}
        offlineMode={offlineMeshMode}
        dtnManager={dtnRef.current || undefined}
        waiting={outboxWaiting}
        onFlushOutbox={() => flushOutbox(true)}
        onRetryMesh={() => { meshPermissionAttemptedRef.current = false; setMeshRetryKey((current) => current + 1); }}
        onOpenRelays={() => { setMeshOpen(false); setRelayHubOpen(true); }}
        only={Boolean(state.settings.meshOnly)}
        forward={state.settings.meshForward !== false} initialCode={meshCode}
        onOnly={(meshOnly) => updateSettings({ meshOnly })} onForward={(meshForward) => updateSettings({ meshForward })}
        onClose={() => {
          setMeshOpen(false);
          if (window.location.hash.startsWith('#mesh=')) {
            const url = new URL(window.location.href); url.hash = ''; window.history.replaceState({ pasargadGuard: false }, '', url);
          }
        }} onContact={(card) => { addContactCard(card); setMeshOpen(false); }} onOpenRouteLog={() => { setMeshOpen(false); setRouteLogOpen(true); }} notify={notify} />

      <RelayHub open={relayHubOpen} relays={state.relays} pool={poolStatus} brokers={relayStatus.connectedBrokers} waiting={outboxWaiting}
        meshOnly={Boolean(state.settings.meshOnly)} onChange={(relays) => setState((prev) => (prev ? { ...prev, relays } : prev))}
        onClose={closeRelayHub} notify={notify} />

      <RouteLogSheet
        open={routeLogOpen}
        onClose={() => setRouteLogOpen(false)}
        notify={notify}
        meshStatus={locked || !appVisible ? 'stopped' : !offlineMeshMode ? 'dormant' : nativeMeshPeers > 0 ? 'peer-found' : nativeMeshLifecycle === 'starting' ? 'starting' : nativeMeshLifecycle === 'scanning' ? 'scanning' : 'stopped'}
        meshPeers={nativeMeshPeers}
        meshConnected={nativeMeshConnected}
        meshDetail={locked ? 'برنامه قفل است.' : !appVisible ? 'برنامه در پس‌زمینه یا صفحه خاموش است.' : !offlineMeshMode ? 'مسیر اینترنت یا رله در دسترس است؛ اسکن Mesh اجرا نمی‌شود.' : nativeMeshLifecycle === 'error' ? 'آمادگی کامل نیست؛ مجوزها و وضعیت بلوتوث/وای‌فای را بررسی کن.' : nativeMeshLifecycle === 'idle' ? 'سرویس بومی Mesh در دسترس نیست یا هنوز شروع نشده است.' : nativeMeshPeers > 0 ? 'حداقل یک همتای متصل گزارش شده است.' : 'جست‌وجوی همتا در حال اجراست؛ هنوز همتایی گزارش نشده است.'}
        onRetryMesh={() => { meshPermissionAttemptedRef.current = false; setMeshRetryKey((current) => current + 1); }}
      />

      <SecondDeviceModal
        open={dupDetected}
        relayLive={relayStatus.connected}
        onClose={() => {
          dismissedDupRef.current = true;
          setDupDetected(false);
        }}
        onCreateHere={switchToSecondDeviceHere}
        onOpenNewTab={openSecondDevice}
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
