import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { auditText, loadStopWords } from './voice-critic.mjs';

describe('@runbynone/voice-critic', () => {
  it('ships exactly 44 Russian and 20 English banned AI-slop phrases', () => {
    const sw = loadStopWords();
    assert.equal(sw.ru.length, 44);
    assert.equal(sw.en.length, 20);
  });

  it('catches corporate AI-slop buzzwords, antithesis templates, and emoji spam', () => {
    const bad =
      'В современном мире базовая гигиена — это настоящий геймченджер. Это не просто пост, а прорыв! 🚀🚀🚀';
    const res = auditText(bad, { strict: true });
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.rule === 'banned_stop_phrase'));
    assert.ok(res.violations.some((v) => v.rule === 'ai_antithesis'));
    assert.ok(res.violations.some((v) => v.rule === 'emoji_spam'));
  });

  it('passes clean direct engineering prose with zero violations', () => {
    const good =
      'Прогнал нишу онлайн-психологов через парсеры за 33 рубля. Из 300 тысяч запросов 97% оказались ботами и накруткой, а реальный спрос почти не сдвинулся.';
    const res = auditText(good, { strict: true });
    assert.equal(res.ok, true);
    assert.equal(res.score, 100);
    assert.equal(res.violations.length, 0);
  });
});
