// Canonical category map. The 495 raw `group-title` values in the playlists
// (English, Spanish, Italian, German, Bangla, Arabic, ...) fold into these.

export const CATEGORY_ORDER = [
  'News',
  'Sports',
  'Entertainment',
  'Movies',
  'Series',
  'Kids',
  'Music',
  'Documentary',
  'Religious',
  'Lifestyle',
  'Learning',
  'General',
  'Other',
];

// First match wins. Keep specific categories above broad ones.
const RULES = [
  [
    'Religious',
    /relig|islam|muslim|quran|koran|christ|gospel|catholic|hindu|buddh|bhajan|kirtan|madani|peace\s*tv|devotional|spiritual|satsang|ধর্ম|ইসলাম|isl[ao]mic|ortodox|jewish|torah/i,
  ],
  [
    'News',
    /news|noticias|notizie|actualit|newscast|أخبار|اخبار|haber|ニュース|뉴스|নিউজ|খবর|समाचार|समाचार|business\s*news|local\s*news/i,
  ],
  ['Sports', /sport|deporte|esporte|спорт|رياض|খেলা| cricket|football|soccer|nba|nfl|f1\b/i],
  [
    'Movies',
    /movie|film|pel[ií]cul|cinema|vod\b|kino|кино|أفلام|افلام|映画|영화|bollywood|nollywood|drive\s*\d+\s*\(movie\)/i,
  ],
  [
    'Series',
    /series|serien|s[eé]ries|novela|telenovela|drama|natok|নাটক|serien|serie\b|drive\s*\d+\s*\(series\)|sitcom|k-drama|kdrama/i,
  ],
  [
    'Kids',
    /kid|cartoon|animat|anime|anim[eé]|children|family|teen|infantil|bambini|enfants|ni[nñ]os|детям|disney|nickelodeon|toon|أطفال|اطفال|शिशु|শিশু/i,
  ],
  [
    'Music',
    /music|m[uú]sica|musik|m[uú]sique|radio|mtv|gaana|gaan|song|hits|beats|\bfm\b|মিউজিক|গান|موسيقى/i,
  ],
  [
    'Documentary',
    /docu|doku|wissen|documental|document[aá]rio|documentaire|nature|histor|investig|true\s*crime|crime|curiosidad|science|discovery|geographic|wildlife|factual|paradise|وثائق/i,
  ],
  [
    'Lifestyle',
    /lifestyle|estilo|style|cooking|food|travel|viaj|outdoor|shop|home|fashion|garden|auto|motor|cars|fitness|health|wellness|decor|real\s*estate|cocina/i,
  ],
  [
    'Learning',
    /educat|learn|cultura|culture|legislat|business|econom|financ|tech|knowledge|course|study|skill|পড়াশোনা/i,
  ],
  [
    'Entertainment',
    /entertain|entretenimiento|intrattenimento|comedy|comedia|reality|talk|variety|retro|classic|competencia|game\s*show|shows?\b|award|celebr|hobby|magazine|other\b|others\b|misc/i,
  ],
];

/** Map a raw group-title (or empty string) to one canonical category. */
export function canonicalGroup(raw) {
  const value = String(raw || '').trim();
  if (!value) return 'General';
  for (const [category, pattern] of RULES) {
    if (pattern.test(value)) return category;
  }
  return 'General';
}
