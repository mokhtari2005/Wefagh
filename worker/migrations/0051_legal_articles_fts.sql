-- مهاجرت ۰۰۵۱: نمایهٔ جست‌وجوی تمام‌متن FTS5 برای مواد قانونی.
-- جدول واسط legal_articles_search متن مواد و عنوان قانون را نگه می‌دارد و جدول مجازی
-- legal_articles_fts روی ستون‌های نرمال‌شدهٔ آن سوار است. نرمال‌سازی (ی/ک فارسی، حذف
-- اعراب و کشیدگی، نیم‌فاصله به فاصله، ارقام فارسی به لاتین) در لایهٔ نوشتن انجام می‌شود
-- (نرمال‌ساز JS در worker/src/persian-text.js و معادل پایتون آن در
-- scripts/import_ekhtebar_corpus.py)؛ تریگرها فقط رونوشت خام را می‌نویسند تا مسیرهایی
-- که نرمال نمی‌کنند هم قابل‌جست‌وجو بمانند. فیلتر status='verified' در نمایه نیست و
-- همچنان در پرس‌وجوی اصلی اعمال می‌شود، پس تغییر وضعیت نیازی به بازنویسی نمایه ندارد.
-- backfill اولیه با scripts/backfill_legal_fts.py انجام می‌شود؛ ~۱۵۰ تا ۲۰۰ هزار ردیف
-- نوشته از سقف روزانهٔ نوشتن Free (۱۰۰ هزار) بیشتر است، پس backfill باید چندروزه پخش شود.
-- جست‌وجوی FTS پشت پرچم legal_search_fts است (پیش‌فرض false) و با خاموش‌کردن آن،
-- جست‌وجو بی‌درنگ به LIKE برمی‌گردد.

CREATE TABLE legal_articles_search (
  id INTEGER PRIMARY KEY,
  body TEXT NOT NULL,
  heading TEXT,
  article_number TEXT NOT NULL,
  law_title TEXT NOT NULL,
  body_norm TEXT NOT NULL,
  law_title_norm TEXT NOT NULL
);

CREATE VIRTUAL TABLE legal_articles_fts USING fts5(
  body_norm, law_title_norm, article_number,
  content='legal_articles_search', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

-- همگام‌سازی جدول واسط با مواد.
CREATE TRIGGER trg_articles_search_ai AFTER INSERT ON legal_articles BEGIN
  INSERT INTO legal_articles_search(id, body, heading, article_number, law_title, body_norm, law_title_norm)
  VALUES (NEW.id, NEW.body, NEW.heading, NEW.article_number,
          (SELECT title FROM legal_laws WHERE id = NEW.law_id),
          NEW.body, (SELECT title FROM legal_laws WHERE id = NEW.law_id));
END;

CREATE TRIGGER trg_articles_search_au AFTER UPDATE OF body, heading, article_number, law_id ON legal_articles BEGIN
  UPDATE legal_articles_search
  SET body = NEW.body, heading = NEW.heading, article_number = NEW.article_number,
      law_title = (SELECT title FROM legal_laws WHERE id = NEW.law_id),
      body_norm = NEW.body,
      law_title_norm = (SELECT title FROM legal_laws WHERE id = NEW.law_id)
  WHERE id = OLD.id;
END;

CREATE TRIGGER trg_articles_search_ad AFTER DELETE ON legal_articles BEGIN
  DELETE FROM legal_articles_search WHERE id = OLD.id;
END;

-- همگام‌سازی نمایهٔ FTS با جدول واسط.
CREATE TRIGGER trg_articles_fts_ai AFTER INSERT ON legal_articles_search BEGIN
  INSERT INTO legal_articles_fts(rowid, body_norm, law_title_norm, article_number)
  VALUES (NEW.id, NEW.body_norm, NEW.law_title_norm, NEW.article_number);
END;

CREATE TRIGGER trg_articles_fts_au AFTER UPDATE ON legal_articles_search BEGIN
  INSERT INTO legal_articles_fts(legal_articles_fts, rowid, body_norm, law_title_norm, article_number)
  VALUES ('delete', OLD.id, OLD.body_norm, OLD.law_title_norm, OLD.article_number);
  INSERT INTO legal_articles_fts(rowid, body_norm, law_title_norm, article_number)
  VALUES (NEW.id, NEW.body_norm, NEW.law_title_norm, NEW.article_number);
END;

CREATE TRIGGER trg_articles_fts_ad AFTER DELETE ON legal_articles_search BEGIN
  INSERT INTO legal_articles_fts(legal_articles_fts, rowid, body_norm, law_title_norm, article_number)
  VALUES ('delete', OLD.id, OLD.body_norm, OLD.law_title_norm, OLD.article_number);
END;

-- تغییر عنوان قانون: عنوان همهٔ مواد آن قانون در جدول واسط به‌روز می‌شود
-- و تریگر trg_articles_fts_au نمایه را همگام می‌کند.
CREATE TRIGGER trg_laws_title_au AFTER UPDATE OF title ON legal_laws BEGIN
  UPDATE legal_articles_search
  SET law_title = NEW.title, law_title_norm = NEW.title
  WHERE id IN (SELECT id FROM legal_articles WHERE law_id = NEW.id);
END;

-- پرچم جست‌وجوی FTS؛ پیش‌فرض false تا رفتار فعلی (LIKE) تغییر نکند.
INSERT OR IGNORE INTO app_settings (setting_key, setting_value) VALUES ('legal_search_fts', 'false');
