import test from 'node:test';
import assert from 'node:assert/strict';
import { handleLegalBank } from '../worker/src/legal-bank.js';

function responseJson(response) {
  return response.json();
}

function dbFor({ docStatus = 'needs_review' } = {}) {
  const calls = [];
  const document = {
    id: 7, slug: 'sample-law', title: 'قانون نمونه', lawType: 'law',
    status: docStatus, officialSourceUrl: 'https://qavanin.ir/sample',
  };
  return {
    calls,
    prepare(sql) {
      return {
        bind(...bindings) {
          return {
            all: async () => {
              calls.push({ sql, bindings });
              if (sql.includes('legal_document_sources')) {
                return { results: [{ key: 'national-regulations', title: 'سامانه ملی قوانین و مقررات', lastSuccessAt: null }] };
              }
              if (sql.includes('GROUP BY sourceName,l.status,a.status')) {
                return { results: [{ sourceName: 'پایگاه خبری اختبار', lawStatus: 'verified', articleStatus: 'needs_review', articles: 4 }] };
              }
              if (sql.includes('GROUP BY sourceName,l.status')) {
                return { results: [{ sourceName: 'پایگاه خبری اختبار', lawStatus: 'verified', documents: 1 }] };
              }
              if (sql.includes('GROUP BY law_type,status')) {
                return { results: [{ type: 'law', status: 'needs_review', count: 1 }] };
              }
              if (sql.includes('FROM legal_laws') && sql.includes('GROUP BY l.id')) {
                return { results: [{ ...document, articleCount: 4 }] };
              }
              if (sql.includes('FROM legal_articles') && sql.includes('ORDER BY id LIMIT')) {
                return { results: [{ number: '1', heading: 'ماده ۱', body: 'متن تأییدشده' }] };
              }
              return { results: [] };
            },
            first: async () => {
              calls.push({ sql, bindings });
              return document;
            },
          };
        },
        all: async () => {
          calls.push({ sql, bindings: [] });
          if (sql.includes('GROUP BY sourceName,l.status,a.status')) return { results: [{ sourceName: 'پایگاه خبری اختبار', lawStatus: 'verified', articleStatus: 'needs_review', articles: 4 }] };
          if (sql.includes('GROUP BY sourceName,l.status')) return { results: [{ sourceName: 'پایگاه خبری اختبار', lawStatus: 'verified', documents: 1 }] };
          if (sql.includes('GROUP BY law_type,status')) return { results: [{ type: 'law', status: 'needs_review', count: 1 }] };
          if (sql.includes('legal_document_sources')) return { results: [{ key: 'national-regulations', title: 'سامانه ملی قوانین و مقررات', lastCheckedAt: null, lastSuccessAt: null, syncStatus: 'warning' }] };
          if (sql.includes('legal_laws')) return { results: [{ ...document, articleCount: 4 }] };
          if (sql.includes('legal_articles')) return { results: [{ total: 4, verified: 0, needsReview: 4 }] };
          return { results: [] };
        },
        first: async () => {
          calls.push({ sql, bindings: [] });
          return document;
        },
      };
    },
  };
}

test('public legal bank statistics are readable without authentication', async () => {
  const DB = dbFor();
  const response = await handleLegalBank(new Request('https://mokhtari.ir/api/legal-bank/public-stats'), { DB }, '/api/legal-bank/public-stats');
  const body = await responseJson(response);
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.byType));
  assert.ok(Array.isArray(body.bySource));
  assert.equal(body.bySource[0].sourceName, 'پایگاه خبری اختبار');
  assert.ok(Array.isArray(body.sources));
  assert.equal(body.sources[0].syncStatus, 'warning');
  assert.ok(DB.calls.some((call) => call.sql.includes('last_success_at IS NULL')));
  assert.ok(Array.isArray(body.latest));
});

test('public search is read-only and does not require a login', async () => {
  const DB = dbFor();
  const response = await handleLegalBank(
    new Request('https://mokhtari.ir/api/legal-bank/public-search?q=قانون'),
    { DB },
    '/api/legal-bank/public-search',
  );
  const body = await responseJson(response);
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.items));
});

test('public document endpoint withholds unverified full text', async () => {
  const DB = dbFor({ docStatus: 'needs_review' });
  const response = await handleLegalBank(new Request('https://mokhtari.ir/api/legal-bank/public-document?id=7'), { DB }, '/api/legal-bank/public-document');
  const body = await responseJson(response);
  assert.equal(response.status, 200);
  assert.equal(body.textAvailable, false);
  assert.deepEqual(body.articles, []);
  assert.equal(body.document.status, 'needs_review');
});

test('public document endpoint returns only verified article text', async () => {
  const DB = dbFor({ docStatus: 'verified' });
  const response = await handleLegalBank(new Request('https://mokhtari.ir/api/legal-bank/public-document?id=7'), { DB }, '/api/legal-bank/public-document');
  const body = await responseJson(response);
  assert.equal(response.status, 200);
  assert.equal(body.textAvailable, true);
  assert.equal(body.articles[0].body, 'متن تأییدشده');
});

test('public endpoints reject non-GET methods', async () => {
  const DB = dbFor();
  const response = await handleLegalBank(new Request('https://mokhtari.ir/api/legal-bank/public-stats', { method: 'POST' }), { DB }, '/api/legal-bank/public-stats');
  assert.equal(response.status, 405);
});
