#!/usr/bin/env node
/**
 * @runbynone/voice-critic — Zero-dependency AI-slop & rhythm linter for RU/EN posts.
 *
 * Bans 44 Russian + 20 English corporate/LLM clichés, "Это не X — это Y" AI antithesis,
 * emoji spam, semicolons, excessive em-dashes, and robotic staccato rhythm.
 *
 * Exit code:
 *   0 = PASS (clean human prose)
 *   1 = FAIL (AI-slop or rhythm violations found — rewrite required)
 *
 * Usage:
 *   node voice-critic.mjs --text "В современном мире синергия — это геймченджер"
 *   node voice-critic.mjs --file post.md --json
 *   cat post.md | node voice-critic.mjs --strict
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_STOP_WORDS_PATH = path.join(__dirname, 'stop-words-44.json');

const CB_START = '(?:^|[^а-яёa-z0-9_])';
const CB_END = '(?=$|[^а-яёa-z0-9_])';
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu;

const AI_ANTITHESIS_PATTERNS = [
  /(?:^|[^а-яёa-z0-9_])это\s+не\s+[^.!?\n]{2,65}[—–-]\s*(?:это\s+)?[^.!?\n]{2,65}/gi,
  /(?:^|[^а-яёa-z0-9_])(?:это\s+)?не\s+просто\s+[^.!?\n]{2,65},\s*а\s+[^.!?\n]{2,65}/gi,
  /(?:^|[^а-яёa-z0-9_])это\s+не\s+[^.!?\n]{2,50},\s*а\s+[^.!?\n]{2,50}/gi,
  /\b(?:it(?:'s|\s+is)|this(?:'s|\s+is))\s+not\s+(?:just\s+)?[^.!?\n]{2,55}(?:,\s*(?:it(?:'s|\s+is)|but)\s+|[—–-]\s*it(?:'s|\s+is)\s+)[^.!?\n]{2,55}/gi,
];

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function loadStopWords(configPath = DEFAULT_STOP_WORDS_PATH) {
  return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

function stripNonProse(raw) {
  return String(raw || '')
    .replace(/<!--[\s\S]*?-->/g, '\n')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/`[^`\n]+`/g, ' code ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s<>"')\]}]+/gi, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ');
}

export function auditText(rawText, options = {}) {
  const stopWords = options.stopWords || loadStopWords(options.configPath);
  const lang = (options.lang || 'auto').toLowerCase();
  const maxEmojis = Number.isFinite(options.maxEmojis) ? options.maxEmojis : 0;
  const strict = Boolean(options.strict);

  const prose = stripNonProse(rawText);
  const violations = [];
  const warnings = [];

  const list =
    lang === 'ru'
      ? stopWords.ru || []
      : lang === 'en'
        ? stopWords.en || []
        : [...(stopWords.ru || []), ...(stopWords.en || [])];

  for (const phrase of list) {
    const clean = String(phrase || '').trim();
    if (!clean) continue;
    const re = new RegExp(`${CB_START}(${escapeRegExp(clean)})${CB_END}`, 'i');
    const match = prose.match(re);
    if (match) {
      violations.push({
        rule: 'banned_stop_phrase',
        match: match[1],
        message: `AI-штамп в бане: «${match[1]}»`,
      });
    }
  }

  for (const re of AI_ANTITHESIS_PATTERNS) {
    re.lastIndex = 0;
    const m = prose.match(re);
    if (m) {
      violations.push({
        rule: 'ai_antithesis',
        match: m[0].trim(),
        message: `Шаблонное AI-противопоставление «это не X — это Y»: «${m[0].trim()}»`,
      });
      break;
    }
  }

  const emojis = prose.match(EMOJI_RE) || [];
  if (emojis.length > maxEmojis) {
    violations.push({
      rule: 'emoji_spam',
      match: emojis.slice(0, 6).join(''),
      message: `Найдено смайликов: ${emojis.length} (лимит: ${maxEmojis})`,
    });
  }

  const semicolons = (prose.match(/;/g) || []).length;
  if (semicolons > 0) {
    const target = strict ? violations : warnings;
    target.push({
      rule: 'semicolon',
      match: ';',
      message: `Точка с запятой в живом тексте (${semicolons} шт.) — разбей на простые фразы`,
    });
  }

  const exclamations = (prose.match(/!/g) || []).length;
  if (exclamations > 1) {
    const target = strict ? violations : warnings;
    target.push({
      rule: 'exclamation_spam',
      match: '!'.repeat(Math.min(exclamations, 3)),
      message: `Слишком много восклицательных знаков (${exclamations}) — эмоцию лучше передавать фактом`,
    });
  }

  const emDashes = (prose.match(/—/g) || []).length;
  if (prose.length < 1200 && emDashes > 2) {
    warnings.push({
      rule: 'em_dash_density',
      match: `— x${emDashes}`,
      message: `Слишком много длинных тире (${emDashes}) для короткого поста — ломает ритм`,
    });
  }

  const score = Math.max(0, 100 - violations.length * 20 - warnings.length * 5);
  return {
    ok: violations.length === 0,
    score,
    stopWordsChecked: list.length,
    violations,
    warnings,
  };
}

function parseArgs(argv) {
  const opts = {
    text: '',
    file: '',
    configPath: DEFAULT_STOP_WORDS_PATH,
    lang: 'auto',
    maxEmojis: 0,
    strict: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--text' && argv[i + 1]) opts.text = argv[++i];
    else if ((a === '--file' || a === '-f') && argv[i + 1]) opts.file = argv[++i];
    else if ((a === '--config' || a === '-c') && argv[i + 1]) opts.configPath = path.resolve(argv[++i]);
    else if (a === '--lang' && argv[i + 1]) opts.lang = argv[++i];
    else if (a === '--max-emojis' && argv[i + 1]) opts.maxEmojis = Number(argv[++i]) || 0;
  }
  return opts;
}

function printHelp() {
  console.log(`@runbynone/voice-critic — deterministic AI-slop & rhythm critic (44 RU + 20 EN stop-phrases)

Usage:
  node voice-critic.mjs --text "Текст поста"
  node voice-critic.mjs --file draft.md [--strict] [--json]
  cat draft.md | node voice-critic.mjs

Options:
  -f, --file <path>      Audit a markdown or text file
  --text <string>        Audit inline text
  -c, --config <path>    Custom stop-words JSON (default: stop-words-44.json)
  --lang <ru|en|auto>    Language filter (default: auto)
  --max-emojis <n>       Allowed emoji count (default: 0)
  --strict               Treat semicolons and multiple ! as hard failures (exit 1)
  --json                 Machine-readable JSON output for AI agent hooks & CI`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  let input = opts.text;
  if (!input && opts.file) {
    input = fs.readFileSync(path.resolve(opts.file), 'utf8');
  } else if (!input && !process.stdin.isTTY) {
    input = fs.readFileSync(0, 'utf8');
  }

  if (!input || !input.trim()) {
    printHelp();
    process.exit(1);
  }

  const result = auditText(input, opts);
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const status = result.ok ? 'PASS' : 'FAIL (EXIT 1 -> REWRITE)';
    console.log(`[voice-critic] ${status} | score=${result.score}/100 | checked=${result.stopWordsChecked} phrases`);
    for (const v of result.violations) {
      console.log(`  [BAN]  ${v.message}`);
    }
    for (const w of result.warnings) {
      console.log(`  [WARN] ${w.message}`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}
