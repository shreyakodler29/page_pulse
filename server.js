const axios = require('axios');
const cheerio = require('cheerio');

const REQUEST_TIMEOUT_MS = 8000;

/**
 * Custom error type so the route handler can map failures to the right
 * HTTP status code instead of guessing from generic Error messages.
 */
class AuditError extends Error {
  constructor(type, message, statusCode) {
    super(message);
    this.type = type; // 'invalid_url' | 'timeout' | 'non_html' | 'fetch_failed'
    this.statusCode = statusCode;
  }
}

/**
 * Validates the URL shape before we ever make a network call.
 * Throws AuditError('invalid_url') if malformed or not http(s).
 */
function assertValidUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw new AuditError('invalid_url', 'That does not look like a valid URL.', 400);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AuditError('invalid_url', 'URL must start with http:// or https://', 400);
  }
  return parsed;
}

/**
 * Pure function: takes raw HTML and returns the report fields that can be
 * derived from parsing alone. Kept separate from the network call so it
 * can be unit tested with fixture HTML strings (no network needed).
 */
function parseHtml(html) {
  const $ = cheerio.load(html);

  const title = $('title').first().text().trim() || null;

  const metaDescription =
    $('meta[name="description"]').attr('content')?.trim() ||
    $('meta[property="og:description"]').attr('content')?.trim() ||
    null;

  const h1Count = $('h1').length;

  let imagesMissingAlt = 0;
  $('img').each((_, el) => {
    const alt = $(el).attr('alt');
    if (alt === undefined || alt.trim() === '') {
      imagesMissingAlt += 1;
    }
  });

  // Strip script/style/noscript before counting words so JS/CSS text
  // doesn't inflate the count.
  const $body = $('body').length ? $('body') : $.root();
  $body.find('script, style, noscript').remove();
  const bodyText = $body.text().replace(/\s+/g, ' ').trim();
  const wordCount = bodyText.length === 0 ? 0 : bodyText.split(' ').length;

  return { title, metaDescription, h1Count, imagesMissingAlt, wordCount };
}

/**
 * Fetches a URL and returns the full audit report.
 * Throws AuditError for: invalid URL, timeout, non-HTML response, or any
 * other fetch failure (DNS error, connection refused, 4xx/5xx, etc).
 */
async function auditUrl(rawUrl) {
  assertValidUrl(rawUrl);

  const startedAt = Date.now();
  let response;
  try {
    response = await axios.get(rawUrl, {
      timeout: REQUEST_TIMEOUT_MS,
      // Treat any HTTP status as "successful fetch" so we can still report
      // it (e.g. a 404 page is still worth auditing/reporting on).
      validateStatus: () => true,
      responseType: 'text',
      maxRedirects: 5,
      headers: {
        'User-Agent': 'PagePulse-Audit-Bot/1.0 (+https://digitalheroesco.com)',
      },
    });
  } catch (err) {
    if (err.code === 'ECONNABORTED') {
      throw new AuditError('timeout', 'The request timed out while fetching the page.', 504);
    }
    throw new AuditError(
      'fetch_failed',
      `Could not reach that URL (${err.code || err.message}).`,
      502
    );
  }

  const responseTimeMs = Date.now() - startedAt;
  const contentType = response.headers['content-type'] || '';

  if (!contentType.includes('text/html')) {
    throw new AuditError(
      'non_html',
      `That URL returned "${contentType.split(';')[0] || 'an unknown content type'}", not HTML, so it can't be audited.`,
      422
    );
  }

  const parsed = parseHtml(response.data);

  return {
    url: rawUrl,
    httpStatus: response.status,
    responseTimeMs,
    ...parsed,
  };
}

module.exports = { auditUrl, parseHtml, assertValidUrl, AuditError };
