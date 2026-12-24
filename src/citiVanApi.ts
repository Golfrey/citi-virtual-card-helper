import CryptoJS from 'crypto-js';
import { JSEncrypt } from 'jsencrypt';
import { KEYUTIL, b64tohex, hextob64 } from 'jsrsasign';

export type CitiVirtualCardStatus = 'ACTIVATED' | 'DEACTIVATED' | string;

export type CitiVirtualCard = {
  cardExpiryDate: string;
  cardNickName: string;
  cardStatus: CitiVirtualCardStatus;
  createdDate: string;
  cvvNumber?: string;
  deActivatedDate?: string | null;
  maxSpendThresholdAmount: number;
  realCardDetails?: {
    accountId: string;
    cardArtUrl: string;
    embossedName: string;
  };
  uuid: string;
  vanVersion: string;
  virtualCardNumber?: string;
};

// Browsers may include response text in JSON parse errors. Keep it out of the UI.
async function readCitiJson<T>(response: Response): Promise<T> {
  try {
    return await response.json();
  } catch {
    throw new Error('Citi returned an unreadable response. Check your session and refresh.');
  }
}

type VirtualAccountsResponse = {
  moreVirtualCardNumberFlag?: boolean;
  nextVirtualCardSequenceNumber?: string;
  virtualCardList?: CitiVirtualCard[];
};

export type SafeVirtualCard = {
  id: string;
  nickname: string;
  status: CitiVirtualCardStatus;
  last4: string;
  expiry: string;
  createdAtMs: number;
  deactivatedAtMs: number | null;
  dailyLimit: number;
  vanVersion: string;
  parentCardId: string;
  parentCardName: string;
  parentCardArtUrl: string | null;
};

export type VirtualCardDetails = {
  cardNumber: string;
  cvv: string;
  expiry: string;
  id: string;
};

export type FetchVirtualCardsResult = {
  cards: SafeVirtualCard[];
  pagesFetched: number;
};

export type FetchVirtualCardsProgress = {
  cardsFetched: number;
  pagesFetched: number;
};

const VIRTUAL_ACCOUNTS_PATH =
  '/gcgapi/prod/public/v1/digital/van/customers/virtualAccounts';
const DEACTIVATE_PATH = '/gcgapi/prod/public/v1/digital/van/customers/deactivate';
const DETAILS_PATH = '/gcgapi/prod/public/v1/digital/van/customers/virtualAccountDetails';
const E2E_KEY_PATH = '/gcgapi/prod/public/v1/security/e2e/key';
const E2E_FIELD_TYPE = 'b';
const E2E_OFFSET_HOURS = -5;
const E2E_BUFFER_SECONDS = -30;

type E2EKeyResponse = {
  exponent: string;
  modulus: string;
};

type E2ESession = {
  clientRandom: string;
  encryptionKey: string;
  eventId: string;
  expiry: Date;
  hmacKey: string;
  iv: string;
  serverRandom: string;
};

type VirtualCardDetailsResponse = {
  cardExpiryDate?: string;
  cardStatus?: CitiVirtualCardStatus;
  cvvNumber?: string;
  uuid: string;
  virtualCardNumber?: string;
};

let e2eSession: E2ESession | null = null;

function readCookieMap() {
  return Object.fromEntries(
    document.cookie
      .split(';')
      .map((part) => {
        const [name, ...valueParts] = part.trim().split('=');
        return [name, decodeURIComponent(valueParts.join('='))];
      })
      .filter(([name]) => Boolean(name)),
  );
}

function getCitiHeaders() {
  const cookies = readCookieMap();

  return {
    accept: 'application/json',
    'content-type': 'application/json',
    businesscode: cookies.businessCode || 'GCB',
    channelid: cookies.channelId || 'CBOL',
    countrycode: cookies.countryCode || 'US',
    appversion: cookies.appVersion || 'CBOL-ANG-2026-05-01',
    client_id: cookies.client_id || '4a51fb19-a1a7-4247-bc7e-18aa56dd1c40',
    'accept-language': 'en_US',
  };
}

function last4From(cardNumber: string | undefined) {
  const digits = String(cardNumber ?? '').replace(/\D/g, '');
  return digits ? digits.slice(-4) : '••••';
}

function parseEpochMs(value: string | null | undefined) {
  if (!value) return null;

  const timestamp = Number(value);
  return Number.isFinite(new Date(timestamp).getTime()) ? timestamp : null;
}

function getCentralTime() {
  const now = new Date();
  const utcTime = now.getTime() + now.getTimezoneOffset() * 60_000;
  return new Date(utcTime + E2E_OFFSET_HOURS * 60 * 60_000);
}

function randomHex(bytes: number) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hmacSha256Hex(payloadHex: string, keyHex: string) {
  return CryptoJS.HmacSHA256(
    CryptoJS.enc.Hex.parse(payloadHex),
    CryptoJS.enc.Hex.parse(keyHex),
  ).toString(CryptoJS.enc.Hex);
}

function aesEncryptHex(message: string, keyHex: string, ivHex: string) {
  return CryptoJS.AES.encrypt(message, CryptoJS.enc.Hex.parse(keyHex), {
    iv: CryptoJS.enc.Hex.parse(ivHex),
  }).ciphertext.toString(CryptoJS.enc.Hex);
}

function aesDecryptUtf8(ciphertextHex: string, keyHex: string, ivHex: string) {
  return CryptoJS.AES.decrypt(
    { ciphertext: CryptoJS.enc.Hex.parse(ciphertextHex) } as CryptoJS.lib.CipherParams,
    CryptoJS.enc.Hex.parse(keyHex),
    { iv: CryptoJS.enc.Hex.parse(ivHex) },
  ).toString(CryptoJS.enc.Utf8);
}

function generateE2EKeys() {
  const premasterSecret = randomHex(128);
  const part1 = premasterSecret.substring(0, 64);
  const part2 = premasterSecret.substring(64, 128);
  const part3 = premasterSecret.substring(128, 192);
  const part4 = premasterSecret.substring(192, 256);

  return {
    clientRandom: randomHex(16),
    encryptionKey: hmacSha256Hex(part2, part1),
    hmacKey: hmacSha256Hex(part4, part1),
    iv: hmacSha256Hex(part3, part1).substring(0, 32),
  };
}

function generateCheckDigit(keyHex: string, ivHex: string) {
  const padded = ' '.padEnd(17, ' ');
  return aesEncryptHex(padded, keyHex, ivHex).substring(0, 6);
}

function decryptE2EValue(value: string, session: E2ESession) {
  const [ciphertextBase64, hmacBase64] = value.split('.');
  if (!ciphertextBase64 || !hmacBase64) {
    throw new Error('Citi returned malformed encrypted card details');
  }

  const ciphertextHex = b64tohex(ciphertextBase64);
  const responseHmacHex = b64tohex(hmacBase64);
  const expectedHmacHex = hmacSha256Hex(ciphertextHex, session.hmacKey);

  if (responseHmacHex !== expectedHmacHex) {
    throw new Error('Citi encrypted card detail HMAC validation failed');
  }

  const decrypted = aesDecryptUtf8(ciphertextHex, session.encryptionKey, session.iv);
  const responseClientRandom = decrypted.substring(0, 32);
  const responseServerRandom = decrypted.substring(32, 64);
  const valueText = decrypted.substring(64);

  if (
    responseClientRandom !== session.clientRandom ||
    responseServerRandom !== session.serverRandom
  ) {
    throw new Error('Citi encrypted card detail random validation failed');
  }

  return valueText;
}

function encryptE2EValue(value: string, session: E2ESession) {
  const payload = `${session.clientRandom}${session.serverRandom}${E2E_FIELD_TYPE}${value}`;
  const ciphertextHex = aesEncryptHex(payload, session.encryptionKey, session.iv);
  const hmacHex = hmacSha256Hex(ciphertextHex, session.hmacKey);
  return `${hextob64(ciphertextHex)}.${hextob64(hmacHex)}`;
}

function getEncryptedKeyPayload(publicKeyResponse: E2EKeyResponse, session: E2ESession) {
  const publicKey = KEYUTIL.getKey({
    e: publicKeyResponse.exponent,
    n: publicKeyResponse.modulus,
  });
  const publicKeyPem = KEYUTIL.getPEM(publicKey);
  const encryptor = new JSEncrypt();
  encryptor.setPublicKey(publicKeyPem);

  const encrypted = encryptor.encrypt(
    `${session.encryptionKey}${session.iv}${session.hmacKey}`,
  );

  if (!encrypted) {
    throw new Error('Unable to encrypt Citi E2E key payload');
  }

  return b64tohex(encrypted);
}

function refreshE2ESessionFromHeaders(response: Response, session: E2ESession) {
  const eventId = response.headers.get('eventid');
  const eventIdExpiryTime = response.headers.get('eventidexpirytime');

  if (!eventId || !eventId.includes('.')) {
    return;
  }

  if (eventIdExpiryTime) {
    try {
      const decryptedSeconds = aesDecryptUtf8(
        b64tohex(eventIdExpiryTime),
        session.encryptionKey,
        session.iv,
      );
      const seconds = Number.parseInt(decryptedSeconds || '1200', 10);
      const expiry = getCentralTime();
      expiry.setSeconds(seconds + E2E_BUFFER_SECONDS);
      session.expiry = expiry;
    } catch {
      const fallback = getCentralTime();
      fallback.setSeconds(1200 + E2E_BUFFER_SECONDS);
      session.expiry = fallback;
    }
  }

  const [serverRandomBase64, serverRandomHmacBase64] = eventId.split('.');
  const serverRandomCiphertextHex = b64tohex(serverRandomBase64);
  const serverRandomHmacHex = b64tohex(serverRandomHmacBase64);
  const expectedHmacHex = hmacSha256Hex(serverRandomCiphertextHex, session.hmacKey);

  if (serverRandomHmacHex !== expectedHmacHex) {
    throw new Error('Citi E2E server random HMAC validation failed');
  }

  const serverRandomPayload = aesDecryptUtf8(
    serverRandomCiphertextHex,
    session.encryptionKey,
    session.iv,
  );

  if (!serverRandomPayload) {
    throw new Error('Unable to decrypt Citi E2E server random');
  }

  session.eventId = eventId;
  session.serverRandom = serverRandomPayload;
}

function hasValidE2ESession() {
  return Boolean(e2eSession?.eventId && e2eSession.expiry > getCentralTime());
}

export function clearCardSession() {
  e2eSession = null;
}

async function getE2ESession(signal?: AbortSignal) {
  if (e2eSession && hasValidE2ESession()) {
    return e2eSession;
  }

  const keyResponse = await fetch(E2E_KEY_PATH, {
    signal,
    credentials: 'include',
    headers: getCitiHeaders(),
    method: 'GET',
  });

  if (!keyResponse.ok) {
    throw new Error(`Citi E2E key request failed with ${keyResponse.status}`);
  }

  const keys = generateE2EKeys();
  const session: E2ESession = {
    ...keys,
    eventId: '',
    expiry: new Date(0),
    serverRandom: '',
  };
  const publicKeyResponse = await readCitiJson<E2EKeyResponse>(keyResponse);
  const encryptedPayload = getEncryptedKeyPayload(publicKeyResponse, session);

  const exchangeResponse = await fetch(E2E_KEY_PATH, {
    signal,
    body: JSON.stringify({
      algorithm: 'AES',
      encKeyCheckDigit: generateCheckDigit(session.encryptionKey, session.iv),
      encryptedPayload,
      hmacKeyCheckDigit: generateCheckDigit(session.hmacKey, session.iv),
    }),
    credentials: 'include',
    headers: getCitiHeaders(),
    method: 'POST',
  });

  if (!exchangeResponse.ok) {
    throw new Error(`Citi E2E key exchange failed with ${exchangeResponse.status}`);
  }

  refreshE2ESessionFromHeaders(exchangeResponse, session);
  if (!session.eventId) {
    throw new Error('Citi did not establish a card detail session.');
  }
  signal?.throwIfAborted();
  e2eSession = session;
  return session;
}

function formatDetailsExpiry(value: string | undefined) {
  if (!value) return '—';
  if (value.length === 4) return `${value.substring(2)}/${value.substring(0, 2)}`;
  return value;
}

function formatCardNumber(value: string) {
  return value.length <= 16 ? value.replace(/\d{4}?(?=.)/g, '$& ') : value;
}

function toSafeVirtualCard(card: CitiVirtualCard): SafeVirtualCard {
  const parentCardName = card.realCardDetails?.embossedName || 'Unknown parent card';

  return {
    id: card.uuid,
    nickname: card.cardNickName || 'Virtual Account Number',
    status: card.cardStatus,
    last4: last4From(card.virtualCardNumber),
    expiry: card.cardExpiryDate || '—',
    createdAtMs: parseEpochMs(card.createdDate) ?? 0,
    deactivatedAtMs: parseEpochMs(card.deActivatedDate) ?? null,
    dailyLimit: card.maxSpendThresholdAmount || 0,
    vanVersion: card.vanVersion,
    parentCardId: card.realCardDetails?.accountId || parentCardName,
    parentCardName,
    parentCardArtUrl: card.realCardDetails?.cardArtUrl || null,
  };
}

export async function fetchAllVirtualCards(
  onProgress?: (progress: FetchVirtualCardsProgress) => void,
  signal?: AbortSignal,
): Promise<FetchVirtualCardsResult> {
  const headers = getCitiHeaders();
  const cards: SafeVirtualCard[] = [];
  let pagesFetched = 0;
  const sequences = new Set<string>();
  const ids = new Set<string>();
  let nextUrl = VIRTUAL_ACCOUNTS_PATH;

  while (nextUrl) {
    pagesFetched += 1;

    const response = await fetch(nextUrl, {
      signal,
      credentials: 'include',
      headers,
      method: 'GET',
    });

    if (!response.ok) {
      throw new Error(`Citi virtual card request failed with ${response.status}`);
    }

    const data = await readCitiJson<VirtualAccountsResponse>(response);
    if (!Array.isArray(data?.virtualCardList)) {
      throw new Error('Citi did not return a virtual card list.');
    }
    for (const card of data.virtualCardList) {
      if (typeof card?.cardStatus !== 'string' || !card.cardStatus) {
        throw new Error('Citi returned a card without a status.');
      }
      if (typeof card.uuid !== 'string' || !card.uuid || ids.has(card.uuid)) {
        throw new Error('Citi returned a missing or duplicate virtual card ID.');
      }
      ids.add(card.uuid);
      cards.push(toSafeVirtualCard(card));
    }
    onProgress?.({ cardsFetched: cards.length, pagesFetched });

    if (!data.moreVirtualCardNumberFlag) break;
    const sequence = data.nextVirtualCardSequenceNumber;
    if (!sequence || sequences.has(sequence)) {
      throw new Error('Citi returned a missing or repeated page token. The list is incomplete.');
    }
    sequences.add(sequence);
    nextUrl = `${VIRTUAL_ACCOUNTS_PATH}?moreVirtualCardNumberFlag=true&nextVirtualCardSequenceNumber=${encodeURIComponent(sequence)}`;
  }

  return { cards, pagesFetched };
}

export async function deactivateVirtualCard(card: Pick<SafeVirtualCard, 'id' | 'parentCardId'>) {
  const response = await fetch(DEACTIVATE_PATH, {
    body: JSON.stringify({
      accountId: card.parentCardId,
      uuid: card.id,
    }),
    credentials: 'include',
    headers: getCitiHeaders(),
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(`Citi deactivate request failed with ${response.status}`);
  }

  const data = await readCitiJson<{ responseStatus?: string }>(response);

  if (data?.responseStatus !== 'SUCCESS') {
    throw new Error('Citi did not confirm deactivation. Refresh to check the card status.');
  }

  return data;
}

type CardIdentity = Pick<SafeVirtualCard, 'id' | 'parentCardId' | 'last4'>;

export class CardNumberUnavailable extends Error {}

async function requestDetails(card: CardIdentity, signal?: AbortSignal) {
  const session = await getE2ESession(signal);
  const encryptedKey = encryptE2EValue('testvan', session);
  const response = await fetch(DETAILS_PATH, {
    signal,
    body: JSON.stringify({
      accountId: card.parentCardId,
      encryptedKey,
      uuid: card.id,
    }),
    credentials: 'include',
    headers: getCitiHeaders(),
    method: 'POST',
  });

  if (!response.ok) {
    e2eSession = null;
    if (response.status === 403) {
      throw new Error('Citi requires MFA before showing this card detail. Reveal it once in Citi, then try again.');
    }

    if (response.status === 404 || response.status === 410) {
      throw new CardNumberUnavailable('Citi did not return a number for this card.');
    }
    throw new Error(`Citi card detail request failed with ${response.status}`);
  }

  const data = await readCitiJson<VirtualCardDetailsResponse>(response);

  if (data?.uuid !== card.id) {
    throw new Error('Citi returned details for a different card. Refresh and try again.');
  }

  if (!data.virtualCardNumber) {
    throw new CardNumberUnavailable('Citi did not return a number for this card.');
  }

  const digits = decryptE2EValue(data.virtualCardNumber, session).replace(/\s/g, '');
  if (!/^\d{13,19}$/.test(digits) || !digits.endsWith(card.last4)) {
    throw new Error('Citi returned an unexpected card number. Refresh and try again.');
  }

  try {
    refreshE2ESessionFromHeaders(response, session);
  } catch {
    e2eSession = null;
  }

  return { data, session, cardNumber: formatCardNumber(digits) };
}

export async function fetchVirtualCardNumber(card: CardIdentity, signal: AbortSignal) {
  const { cardNumber } = await requestDetails(card, signal);
  return cardNumber;
}

export async function fetchVirtualCardDetails(card: CardIdentity, signal?: AbortSignal): Promise<VirtualCardDetails> {
  const { data, session, cardNumber } = await requestDetails(card, signal);
  if (!data.cvvNumber) throw new Error('Citi did not return a CVV.');
  return {
    id: data.uuid,
    cardNumber,
    cvv: decryptE2EValue(data.cvvNumber, session),
    expiry: formatDetailsExpiry(data.cardExpiryDate),
  };
}
