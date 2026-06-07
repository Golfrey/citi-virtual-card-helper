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
  return Number.isFinite(timestamp) ? timestamp : null;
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
): Promise<FetchVirtualCardsResult> {
  const headers = getCitiHeaders();
  const cards: SafeVirtualCard[] = [];
  let pagesFetched = 0;
  let nextUrl = VIRTUAL_ACCOUNTS_PATH;

  while (nextUrl) {
    pagesFetched += 1;

    const response = await fetch(nextUrl, {
      credentials: 'include',
      headers,
      method: 'GET',
    });

    if (!response.ok) {
      throw new Error(`Citi virtual card request failed with ${response.status}`);
    }

    const data = (await response.json()) as VirtualAccountsResponse;
    cards.push(...(data.virtualCardList ?? []).map(toSafeVirtualCard));
    onProgress?.({ cardsFetched: cards.length, pagesFetched });

    if (data.moreVirtualCardNumberFlag && data.nextVirtualCardSequenceNumber) {
      nextUrl = `${VIRTUAL_ACCOUNTS_PATH}?moreVirtualCardNumberFlag=true&nextVirtualCardSequenceNumber=${encodeURIComponent(
        data.nextVirtualCardSequenceNumber,
      )}`;
    } else {
      nextUrl = '';
    }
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

  const data = (await response.json()) as {
    responseMessage?: string;
    responseStatus?: string;
  };

  if (data.responseStatus && data.responseStatus !== 'SUCCESS') {
    throw new Error(data.responseMessage || 'Citi did not deactivate the virtual card');
  }

  return data;
}
