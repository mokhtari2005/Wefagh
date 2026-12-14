// صفحه‌های رسانه: فهرست مقاله‌ها، متن مقاله، و قسمت‌های پادکست. DOM امن.
import { getJson } from './api.js';
import { messageFor } from './auth-messages.js';
import { formatShamsi } from './shamsi.js';
import { h } from './dom.js';

function shamsi(iso) {
  return formatShamsi(new Date(`${iso}T12:00:00Z`));
}

function whatsappShare(title, url) {
  const text = `${title}\n${url}`;
  return h('a', {
    class: 'whatsapp-share',
    href: `https://wa.me/?text=${encodeURIComponent(text)}`,
    target: '_blank',
    rel: 'noopener noreferrer',
    'aria-label': `اشتراک‌گذاری ${title} در واتساپ`,
    text: 'اشتراک‌گذاری در واتساپ',
  });
}

function errorBox(res) {
  return h('p', { class: 'form-status err', role: 'alert', text: messageFor(res.networkError ? 'NETWORK' : res.data?.error) });
}

export async function mediaHome() {
  const wrap = h('div', {}, [
    h('h1', { text: 'رسانه و اندیشه' }),
    h('p', { class: 'lead', text: 'یادداشت‌ها، آموزش‌های کوتاه و پادکست‌های حقوقی و مجموعه‌های صوتی همکار.' }),
  ]);
  const [articles, news] = await Promise.all([getJson('/api/media/articles'), getJson('/api/media/news')]);

  wrap.append(h('h2', { text: 'خبرهای روز حقوقی، قضایی و پارلمانی' }), h('p', { class: 'muted', text: 'گزیده خبرهای مرتبط از خبرگزاری‌ها و منابع داخلی؛ برای جزئیات، متن کامل را در پایگاه منتشرکننده بخوانید.' }));
  if (!news.ok) {
    wrap.append(errorBox(news));
  } else if (!news.data.news.length) {
    wrap.append(h('p', { class: 'muted', text: 'هنوز خبر تازه‌ای در دسته‌های حقوقی، قضایی و پارلمانی دریافت نشده است.' }));
  } else {
    const newsGrid = h('div', { class: 'cards' });
    for (const item of news.data.news.slice(0, 5)) {
      newsGrid.append(h('article', { class: 'card' }, [
        h('span', { class: 'badge', text: item.category }),
        h('h3', { text: item.title }),
        h('p', { text: item.summary }),
        h('p', { class: 'muted', text: `${item.source} · ${shamsi(item.publishedAt.slice(0, 10))}` }),
        h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer', text: 'متن کامل در منبع اصلی' }),
        whatsappShare(item.title, item.url),
      ]));
    }
    wrap.append(newsGrid);
  }

  wrap.append(h('h2', { text: 'یادداشت‌ها' }));
  if (!articles.ok) {
    wrap.append(errorBox(articles));
  } else {
    const grid = h('div', { class: 'cards' });
    for (const a of articles.data.articles.slice(0, 2)) {
      grid.append(
        h('article', { class: 'card' }, [
          h('a', { href: `#/media/${a.slug}` }, [
            h('span', { class: 'badge', text: shamsi(a.publishedAt) }),
            h('h3', { text: a.title }),
            h('p', { text: a.summary }),
          ]),
          whatsappShare(a.title, `https://mokhtari.ir/#/media/${encodeURIComponent(a.slug)}`),
        ])
      );
    }
    wrap.append(grid);
  }

  wrap.append(
    h('h2', { text: 'پادکست آکادمی وکالت شهرام مختاری' }),
    h('p', { class: 'muted', text: 'فهرست قسمت‌ها و پخش مستقیم مجموعهٔ منتشرشده در Spotify.' }),
    h('div', { class: 'spotify-embed' }, [
      h('iframe', {
        title: 'پادکست‌های آکادمی وکالت شهرام مختاری در Spotify',
        src: 'https://open.spotify.com/embed/show/0n717NWBhlcn6MJLBNnEbN?utm_source=generator',
        width: '100%',
        height: '352',
        frameborder: '0',
        allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture',
        loading: 'lazy',
        allowfullscreen: '',
      }),
    ]),
    h('p', {}, [
      h('a', {
        href: 'https://open.spotify.com/show/0n717NWBhlcn6MJLBNnEbN',
        target: '_blank',
        rel: 'noopener noreferrer',
        text: 'مشاهدهٔ همهٔ قسمت‌ها در Spotify',
      }),
    ])
  );
  return wrap;
}

export async function articlePage(slug) {
  const wrap = h('div');
  const res = await getJson(`/api/media/articles/${encodeURIComponent(slug)}`);
  if (!res.ok) {
    wrap.append(h('h1', { text: 'مقاله پیدا نشد' }), h('p', {}, [h('a', { href: '#/media', text: 'بازگشت به رسانه' })]));
    return wrap;
  }
  const a = res.data.article;
  wrap.append(
    h('h1', { text: a.title }),
    h('p', { class: 'muted', text: `${a.author} · ${shamsi(a.publishedAt)}` }),
    whatsappShare(a.title, `https://mokhtari.ir/#/media/${encodeURIComponent(a.slug)}`),
    ...a.body.map((p) => h('p', { text: p })),
    h('p', {}, [h('a', { href: '#/media', text: 'بازگشت به رسانه' })])
  );
  return wrap;
}
