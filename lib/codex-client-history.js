'use strict';

// Retry only idempotent history reads, always from the same opaque cursor.
async function historyPage(server, method, params) {
  let limit = params.limit;
  for (;;) {
    try {
      const page = await server.request(method, { ...params, limit });
      if (!Array.isArray(page.data) || (page.nextCursor && page.nextCursor === params.cursor))
        throw Error('HISTORY_PAGE_INVALID');
      return page;
    } catch (error) {
      if (error.message !== 'APP_SERVER_RESPONSE_TOO_LARGE' || limit === 1) throw error;
      limit = Math.floor(limit / 2);
    }
  }
}

async function itemPage(server, threadId, limit, cursor) {
  // The server can cap pages at 100. Fill the visible window with at most
  // three reads, stopping early for output-heavy histories.
  const entries = [];
  let size = 0;
  for (let i = 0; i < 3; i++) {
    const page = await historyPage(server, 'thread/items/list', {
      threadId, sortDirection:'desc', limit:Math.min(100, limit - entries.length),
      ...(cursor ? {cursor} : {})
    });
    entries.push(...page.data);
    cursor = page.nextCursor || null;
    size += JSON.stringify(page.data).length;
    if (!cursor || entries.length >= limit || size >= 1024 * 1024) break;
  }
  // A turn may span many pages. Keep the existing chronological UI shape.
  const turns = [];
  for (const { turnId, item } of entries.reverse()) {
    if (!turnId || !item?.id) throw Error('HISTORY_PAGE_INVALID');
    if (turns.at(-1)?.id !== turnId) turns.push({ id:turnId, items:[] });
    turns.at(-1).items.push(item);
  }
  return { turns, nextCursor:cursor };
}

module.exports = { historyPage, itemPage };
