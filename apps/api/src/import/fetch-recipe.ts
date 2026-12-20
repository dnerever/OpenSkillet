import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';
import { findRecipeNode, NotARecipeError, toRecipeDocument, type Converted } from './jsonld.ts';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 20_000;

type Address = { address: string; family: number };
type PageResponse = {
  status: number;
  headers: { location?: string; contentType?: string; contentLength?: string };
  body: string;
};

/** Network boundary, injectable so the fetch path is testable without internet access. */
export type ImportNetwork = {
  resolve: (hostname: string) => Promise<Address[]>;
  request: (url: URL, address: Address, signal: AbortSignal) => Promise<PageResponse>;
};

export class ImportUrlError extends Error {
  readonly status: 400 | 422;
  readonly code: string;
  constructor(code: string, message: string, status: 400 | 422) {
    super(message);
    this.name = 'ImportUrlError';
    this.code = code;
    this.status = status;
  }
}

/** An honest user agent rather than a borrowed browser one. */
export const IMPORT_USER_AGENT =
  'Mozilla/5.0 (compatible; OpenSkillet-import/1.0; personal bookmark import)';

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

function isPrivateOrReserved(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateOrReservedV4(address);
  if (family !== 6) return true;

  const words = ipv6Words(address);
  if (!words) return true;
  if (words.every((word) => word === 0)) return true;
  if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true;

  // IPv4-mapped (including its hexadecimal spelling) and IPv4-compatible
  // addresses must be judged by the IPv4 ranges they carry.
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    return isPrivateOrReservedV4(
      `${words[6]! >> 8}.${words[6]! & 255}.${words[7]! >> 8}.${words[7]! & 255}`,
    );
  }
  if (words.slice(0, 6).every((word) => word === 0)) return true;

  const first = words[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // unique local, fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // link-local, fe80::/10
  if ((first & 0xff00) === 0xff00) return true; // multicast, ff00::/8
  if (first === 0x2001 && words[1] === 0x0db8) return true; // documentation
  return false;
}

function ipv6Words(address: string): number[] | null {
  let value = address.toLowerCase().split('%')[0] ?? '';
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    const ipv4 = value.slice(lastColon + 1);
    if (isIP(ipv4) !== 4) return null;
    const octets = ipv4.split('.').map(Number);
    value = `${value.slice(0, lastColon)}:${((octets[0]! << 8) | octets[1]!).toString(16)}:${((octets[2]! << 8) | octets[3]!).toString(16)}`;
  }

  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const parts = [...left, ...Array.from({ length: missing }, () => '0'), ...right];
  if (parts.length !== 8 || parts.some((part) => !/^[\da-f]{1,4}$/.test(part))) return null;
  return parts.map((part) => parseInt(part, 16));
}

function isPrivateOrReservedV4(address: string): boolean {
  const parts = address.split('.').map(Number);
  const [a, b, c] = parts;
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a !== undefined && a >= 224) return true;
  return false;
}

/** Rejects anything but HTTP(S) before performing DNS or a request. */
function parseImportableUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ImportUrlError('invalid_url', 'That is not a valid URL.', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ImportUrlError('invalid_url', 'The URL must start with http:// or https://.', 400);
  }
  if (url.username || url.password) {
    throw new ImportUrlError(
      'invalid_url',
      'URLs with embedded credentials cannot be imported.',
      400,
    );
  }
  url.hash = '';
  return url;
}

const contentTypeOf = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

function requestPinned(url: URL, address: Address, signal: AbortSignal): Promise<PageResponse> {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const req = request(
      {
        protocol: url.protocol,
        hostname: hostnameOf(url),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: {
          'User-Agent': IMPORT_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'identity',
        },
        signal,
        // The socket connects to the address we validated, while TLS continues
        // to verify the certificate against the URL's original hostname.
        lookup: (_hostname, options, callback) => {
          if (typeof options === 'object' && options.all) {
            callback(null, [{ address: address.address, family: address.family }]);
          } else {
            callback(null, address.address, address.family);
          }
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const headers = {
          location: contentTypeOf(response.headers.location),
          contentType: contentTypeOf(response.headers['content-type']),
          contentLength: contentTypeOf(response.headers['content-length']),
        };
        if ((status >= 300 && status < 400) || status < 200 || status >= 300) {
          settled = true;
          response.destroy();
          resolve({ status, headers, body: '' });
          return;
        }

        const declaredLength = Number(headers.contentLength);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
          response.destroy();
          fail(new ImportUrlError('response_too_large', 'That page is too large to import.', 422));
          return;
        }

        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer | string) => {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buffer.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            response.destroy();
            fail(
              new ImportUrlError('response_too_large', 'That page is too large to import.', 422),
            );
            return;
          }
          chunks.push(buffer);
        });
        response.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({ status, headers, body: Buffer.concat(chunks).toString('utf8') });
        });
        response.on('error', fail);
      },
    );
    req.on('error', fail);
    req.end();
  });
}

const defaultNetwork: ImportNetwork = {
  resolve: async (hostname) => {
    const family = isIP(hostname);
    if (family !== 0) return [{ address: hostname, family }];
    return lookup(hostname, { all: true, verbatim: true });
  },
  request: requestPinned,
};

function withTimeout<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('Import timed out'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const error = new Error('Import timed out');
      error.name = 'TimeoutError';
      reject(error);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

async function publicAddress(
  url: URL,
  network: ImportNetwork,
  signal: AbortSignal,
): Promise<Address> {
  const hostname = hostnameOf(url);
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    throw new ImportUrlError('blocked_host', 'That address cannot be imported from.', 400);
  }

  let addresses: Address[];
  try {
    const family = isIP(hostname);
    addresses =
      family === 0
        ? await withTimeout(network.resolve(hostname), signal)
        : [{ address: hostname, family }];
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new ImportUrlError('timed_out', 'That page took too long to load.', 422);
    }
    throw new ImportUrlError('unreachable_host', "That address couldn't be resolved.", 422);
  }
  if (addresses.length === 0) {
    throw new ImportUrlError('unreachable_host', "That address couldn't be resolved.", 422);
  }
  if (addresses.some(({ address }) => isPrivateOrReserved(address))) {
    throw new ImportUrlError('blocked_host', 'That address cannot be imported from.', 400);
  }
  return addresses[0]!;
}

async function fetchPage(
  initialUrl: URL,
  network: ImportNetwork,
  timeoutMs: number,
): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = initialUrl;

  for (let redirects = 0; ; redirects++) {
    const address = await publicAddress(url, network, signal);
    let response: PageResponse;
    try {
      response = await network.request(url, address, signal);
    } catch (err) {
      if (err instanceof ImportUrlError) throw err;
      const timedOut =
        signal.aborted ||
        (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'));
      throw new ImportUrlError(
        timedOut ? 'timed_out' : 'fetch_failed',
        timedOut ? 'That page took too long to load.' : "That page couldn't be reached.",
        422,
      );
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (!response.headers.location) {
        throw new ImportUrlError(
          'fetch_failed',
          `That page responded with HTTP ${response.status}.`,
          422,
        );
      }
      if (redirects >= MAX_REDIRECTS) {
        throw new ImportUrlError('too_many_redirects', 'That page redirected too many times.', 422);
      }
      try {
        url = new URL(response.headers.location, url);
      } catch {
        throw new ImportUrlError('fetch_failed', 'That page returned an invalid redirect.', 422);
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new ImportUrlError(
          'invalid_url',
          'The URL must start with http:// or https://.',
          400,
        );
      }
      if (url.username || url.password) {
        throw new ImportUrlError(
          'invalid_url',
          'URLs with embedded credentials cannot be imported.',
          400,
        );
      }
      url.hash = '';
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      throw new ImportUrlError(
        'fetch_failed',
        `That page responded with HTTP ${response.status}.`,
        422,
      );
    }
    if (
      response.headers.contentType &&
      !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(response.headers.contentType)
    ) {
      throw new ImportUrlError('not_html', 'That address did not return a recipe page.', 422);
    }
    if (Buffer.byteLength(response.body, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new ImportUrlError('response_too_large', 'That page is too large to import.', 422);
    }
    return response.body;
  }
}

/**
 * Validate and fetch each redirect target independently. Each socket is pinned
 * to an address from the exact DNS answer that was checked, preventing
 * redirects and DNS rebinding from reaching private or link-local services.
 */
export async function fetchRecipeFromUrl(
  rawUrl: string,
  options?: { tags?: string[] | undefined; title?: string | undefined },
  network: ImportNetwork = defaultNetwork,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Converted> {
  const url = parseImportableUrl(rawUrl);
  const html = await fetchPage(url, network, timeoutMs);
  const node = findRecipeNode(html);
  if (!node) {
    throw new ImportUrlError('no_recipe_found', "That page doesn't list a recipe.", 422);
  }

  return toRecipeDocument(node, {
    url: url.toString(),
    tags: options?.tags,
    title: options?.title,
  });
}

export { NotARecipeError };
