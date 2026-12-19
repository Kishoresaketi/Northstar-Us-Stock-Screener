/* Data access for the Northstar front end.
 *
 * Two modes, same response shapes:
 * - API mode (local server.py, or Vercel): live /api/* endpoints.
 * - Static mode (GitHub Pages, which cannot run Python): pre-built JSON files
 *   under data/, refreshed hourly by .github/workflows/refresh-data.yml.
 * Static mode is active on *.github.io hostnames, or with ?static=1.
 */
const NorthstarAPI = (() => {
  const params = new URLSearchParams(window.location.search);
  const staticMode = window.location.hostname.endsWith('github.io') || params.get('static') === '1';

  // P0 audit: every request is time-bounded, identical in-flight GETs
  // are de-duplicated, and one bounded retry covers a transient
  // network/5xx failure. Without this a hung fetch left the market
  // strip on "Connecting…" and profile sections on "Loading…" forever,
  // and the 60 s refresh timers stacked duplicate requests. 429 and
  // other 4xx are never retried (retrying a rate limit makes it worse).
  const REQUEST_TIMEOUT_MS = 15000;
  const inFlight = new Map();

  async function fetchJSONOnce(url) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      const response = await fetch(url, controller
        ? { cache: 'default', signal: controller.signal } : { cache: 'default' });
      if (!response.ok) {
        const error = new Error(`Request failed: ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return await response.json();
    } catch (error) {
      if (error && error.name === 'AbortError') {
        const timeout = new Error('Request timed out');
        timeout.code = 'timeout';
        throw timeout;
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function getJSON(url) {
    const existing = inFlight.get(url);
    if (existing) return existing;
    const promise = (async () => {
      try {
        return await fetchJSONOnce(url);
      } catch (error) {
        const retryable = !error.status || error.status >= 500;
        if (!retryable) throw error;
        await new Promise(resolve => setTimeout(resolve, 400));
        return fetchJSONOnce(url);
      }
    })();
    inFlight.set(url, promise);
    // Clear on settle so a later refresh really refetches; both
    // branches handled here so this never adds an unhandled rejection.
    promise.then(() => inFlight.delete(url), () => inFlight.delete(url));
    return promise;
  }

  function cleanSymbols(symbols) {
    const seen = new Set();
    const out = [];
    for (const value of Array.isArray(symbols) ? symbols : []) {
      const symbol = String(value == null ? '' : value).trim().toUpperCase();
      if (/^[A-Z0-9.^\-]{1,12}$/.test(symbol) && !seen.has(symbol)) {
        seen.add(symbol);
        out.push(symbol);
      }
    }
    return out;
  }
  function chunksOf(list, size) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }
  function isObject(value) {
    return value != null && typeof value === 'object' && !Array.isArray(value);
  }

  function fileFor(symbol) {
    return symbol.replace(/[^A-Za-z0-9.]/g, '_');
  }

  async function quotes(rawSymbols) {
    const symbols = cleanSymbols(rawSymbols);
    if (!symbols.length) throw new Error('Quote data unavailable');
    if (!staticMode) {
      // The API caps a batch at 25 symbols; chunk instead of sending a
      // list the server must reject wholesale.
      const parts = await Promise.all(chunksOf(symbols, 25).map(chunk =>
        getJSON(`/api/quotes?symbols=${encodeURIComponent(chunk.join(','))}`)));
      const merged = { quotes: [], failed: [], partial: false, updatedAt: null, cached: false };
      for (const part of parts) {
        if (!isObject(part) || !Array.isArray(part.quotes)) throw new Error('Quote data unavailable');
        merged.quotes.push(...part.quotes.filter(q => isObject(q) && typeof q.symbol === 'string'));
        if (Array.isArray(part.failed)) merged.failed.push(...part.failed);
        merged.partial = merged.partial || Boolean(part.partial) || merged.failed.length > 0;
        merged.cached = merged.cached || Boolean(part.cached);
        if (typeof part.updatedAt === 'number' && Number.isFinite(part.updatedAt)
          && (merged.updatedAt == null || part.updatedAt > merged.updatedAt)) {
          merged.updatedAt = part.updatedAt;
        }
      }
      if (!merged.quotes.length) throw new Error('Quote data unavailable');
      return merged;
    }
    const results = await Promise.allSettled(symbols.map(symbol => getJSON(`data/quotes/${fileFor(symbol)}.json`)));
    const ok = results.filter(result => result.status === 'fulfilled').map(result => result.value).filter(q => isObject(q) && typeof q.symbol === 'string');
    if (!ok.length) throw new Error('Quote data unavailable');
    // updatedAt is the newest stored generatedAt, or null when no quote
    // carries one -- never epoch 0 dressed up as a real time (Phase 11).
    const stamps = ok.map(quote => quote.generatedAt)
      .filter(ts => typeof ts === 'number' && Number.isFinite(ts) && ts > 0);
    return { quotes: ok, updatedAt: stamps.length ? Math.max(...stamps) : null, cached: false };
  }

  async function chart(rawSymbol, range) {
    const symbol = cleanSymbols([rawSymbol])[0];
    if (!symbol || !['1d', '1mo', '6mo', '1y', '3y', '5y', '10y', 'max'].includes(range)) {
      throw new Error('Chart data unavailable');
    }
    const checked = data => {
      if (!isObject(data) || !Array.isArray(data.points)) throw new Error('Chart data unavailable');
      return data;
    };
    if (!staticMode) return checked(await getJSON(`/api/chart?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(range)}`));
    // Intraday points go stale within minutes, so the static build does
    // not store a 1d file per ticker. Try the live endpoint first (it
    // exists on Vercel even with ?static=1); on a purely static host it
    // fails and the stored-file lookup below decides the outcome.
    if (range === '1d') {
      try { return checked(await getJSON(`/api/chart?symbol=${encodeURIComponent(symbol)}&range=1d`)); }
      catch (e) { /* fall through to the stored file, if any */ }
    }
    return checked(await getJSON(`data/chart/${fileFor(symbol)}-${range}.json`));
  }

  async function fundamentals(rawSymbols) {
    const symbols = cleanSymbols(rawSymbols);
    if (!symbols.length) throw new Error('Fundamentals unavailable');
    if (!staticMode) {
      const parts = await Promise.all(chunksOf(symbols, 25).map(chunk =>
        getJSON(`/api/fundamentals?symbols=${encodeURIComponent(chunk.join(','))}`)));
      const merged = { fundamentals: {}, updatedAt: null };
      for (const part of parts) {
        if (!isObject(part) || !isObject(part.fundamentals)) throw new Error('Fundamentals unavailable');
        Object.assign(merged.fundamentals, part.fundamentals);
        if (typeof part.updatedAt === 'number' && Number.isFinite(part.updatedAt)
          && (merged.updatedAt == null || part.updatedAt > merged.updatedAt)) {
          merged.updatedAt = part.updatedAt;
        }
      }
      if (!Object.keys(merged.fundamentals).length) throw new Error('Fundamentals unavailable');
      return merged;
    }
    const results = await Promise.allSettled(symbols.map(symbol => getJSON(`data/fundamentals/${fileFor(symbol)}.json`)));
    const out = {};
    results.forEach((result, index) => { if (result.status === 'fulfilled' && isObject(result.value)) out[symbols[index]] = result.value; });
    if (!Object.keys(out).length) throw new Error('Fundamentals unavailable');
    // Static fundamentals carry no build timestamp in the file, so the
    // honest updatedAt is null -- Date.now() would claim they were
    // built this second (Phase 11).
    return { fundamentals: out, updatedAt: null };
  }

  async function financials(rawSymbol) {
    const symbol = cleanSymbols([rawSymbol])[0];
    if (!symbol) throw new Error('Financials unavailable');
    const data = !staticMode
      ? await getJSON(`/api/financials?symbol=${encodeURIComponent(symbol)}`)
      : await getJSON(`data/financials/${fileFor(symbol)}.json`);
    if (!isObject(data)) throw new Error('Financials unavailable');
    return data;
  }

  let searchIndex = null;
  let searchIndexPromise = null;
  async function search(query) {
    const text = String(query || '').trim().toUpperCase().slice(0, 50);
    if (!text) return [];
    if (!staticMode) {
      const data = await getJSON(`/api/search?q=${encodeURIComponent(text)}`);
      return (isObject(data) && Array.isArray(data.results) ? data.results : [])
        .filter(entry => isObject(entry) && typeof entry.symbol === 'string'
          && typeof entry.name === 'string')
        .slice(0, 10);
    }
    // Static mode: the pre-built index covers the full listed universe
    // (5,530 companies). Anything outside it needs the live API.
    if (!searchIndex) {
      if (!searchIndexPromise) {
        searchIndexPromise = getJSON('data/search-index.json')
          .then(data => {
            if (!Array.isArray(data)) throw new Error('Search index unavailable');
            searchIndex = data.filter(entry => isObject(entry)
              && typeof entry.symbol === 'string' && typeof entry.name === 'string');
            return searchIndex;
          })
          .catch(error => { searchIndexPromise = null; throw error; });
      }
      await searchIndexPromise;
    }
    const matches = searchIndex.filter(entry =>
      entry.symbol.includes(text) || entry.name.toUpperCase().includes(text));
    matches.sort((a, b) => (a.symbol.startsWith(text) ? 0 : 1) - (b.symbol.startsWith(text) ? 0 : 1) || a.symbol.localeCompare(b.symbol));
    return matches.slice(0, 10).map(entry => ({ ...entry, inUniverse: true }));
  }

  return { quotes, chart, fundamentals, financials, search, staticMode };
})();
