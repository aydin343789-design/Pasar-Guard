import { encodeContactCard, identityToCard } from './crypto';
import type { LocalIdentity } from './types';
import { buildCompactWebLink, buildShortWebLink, makeShortCode } from './shortLinks';

export interface ContactInviteLink {
  code: string;
  payload: string;
  linkUrl: string;
  usesShortLookup: boolean;
}

/** One canonical self-invite builder shared by Profile and Add Contact. */
export function buildContactInvite(identity: LocalIdentity): ContactInviteLink {
  const code = makeShortCode('u', identity.ed25519Public);
  const payload = encodeContactCard(identityToCard(identity));
  const hasShareableAvatar =
    typeof identity.avatarUrl === 'string' &&
    identity.avatarUrl.startsWith('data:image/') &&
    identity.avatarUrl.length <= 180_000;

  return {
    code,
    payload,
    linkUrl: hasShareableAvatar ? buildShortWebLink(code) : buildCompactWebLink(payload),
    usesShortLookup: hasShareableAvatar,
  };
}
